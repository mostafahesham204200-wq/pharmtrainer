// @ts-check
import { getAll, runAtomicBatch } from '../data/db.js';
import { readZip } from '../data/zipCodec.js';
import { processImage } from '../data/imageProcessor.js';
import { parseXlsx, parseCsv } from '../data/xlsxReader.js';
import { planImport } from '../domain/importPlanner.js';
import { generateId, normalizeText } from '../domain/normalize.js';
import { buildBrandKey } from '../domain/identity.js';

async function sha256Hex(uint8) {
  const hash = await crypto.subtle.digest('SHA-256', uint8);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function processImageBytes(bytes, filename) {
  const hash = await sha256Hex(bytes);
  const { displayBlob, thumbBlob, width, height } = await processImage(bytes);
  return { id: generateId(), thumbBlob, displayBlob, width, height, sha256: hash, originalFilename: filename, createdAt: Date.now() };
}

export async function prepareImportFile(file, defaultCategory) {
  const name = file.name.toLowerCase();
  let rows = [];
  const imageFiles = new Map();

  if (name.endsWith('.zip')) {
    const entries = await readZip(await file.arrayBuffer());
    for (const [k, bytes] of entries) {
      const lower = k.toLowerCase();
      const base = k.split('/').pop() || k;
      if (lower.endsWith('.xlsx')) rows = await parseXlsx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      else if (lower.endsWith('.csv') && rows.length === 0) rows = parseCsv(new TextDecoder('utf-8').decode(bytes));
      else if (/\.(jpe?g|png|webp)$/.test(lower)) imageFiles.set(base.toLowerCase(), bytes);
    }
    if (rows.length === 0) return { ok: false, error: 'لم يتم العثور على ملف Excel أو CSV داخل ملف الـ ZIP.' };
  } else if (name.endsWith('.xlsx')) {
    rows = await parseXlsx(await file.arrayBuffer());
  } else if (name.endsWith('.csv')) {
    rows = parseCsv(await file.text());
  } else {
    return { ok: false, error: 'صيغة غير مدعومة. ارفع ملف .zip أو .xlsx أو .csv.' };
  }

  const [brands, variants, classes, indications] = await Promise.all([
    getAll('brands'), getAll('variants'), getAll('drugClasses'), getAll('indications')
  ]);
  const plan = planImport(rows, { brands, variants, classes, indications }, {
    defaultCategory,
    availableImageNames: new Set(imageFiles.keys())
  });
  return { ok: true, plan, imageFiles };
}

export async function commitImportPlan(plan, imageFiles, acceptedConflictRows = new Set()) {
  const now = Date.now();
  const [brands, variants, classes, indications, images] = await Promise.all([
    getAll('brands'), getAll('variants'), getAll('drugClasses'), getAll('indications'), getAll('images')
  ]);

  const brandMap = new Map(brands.filter((b) => !b.deletedAt).map((b) => [b.nameKey, b]));
  const variantById = new Map(variants.map((v) => [v.id, v]));
  const classMap = new Map(classes.map((c) => [c.labelKey, c]));
  const indMap = new Map(indications.map((i) => [i.labelKey, i]));
  const imgByHash = new Map(images.map((im) => [im.sha256, im]));

  const ops = [];

  const ensureTax = (store, map, label) => {
    if (!label) return undefined;
    const k = normalizeText(label);
    let rec = map.get(k);
    if (!rec) {
      rec = { id: generateId(), label, labelKey: k, aliases: [], createdAt: now, updatedAt: now };
      map.set(k, rec);
      ops.push({ store, op: 'put', value: rec });
    }
    return rec.id;
  };

  const ensureImage = async (filename) => {
    if (!filename) return undefined;
    const bytes = imageFiles.get(filename.toLowerCase());
    if (!bytes) return undefined;
    const rec = await processImageBytes(bytes, filename);
    const existing = imgByHash.get(rec.sha256);
    if (existing) return existing.id;
    imgByHash.set(rec.sha256, rec);
    ops.push({ store: 'images', op: 'put', value: rec });
    return rec.id;
  };

  for (const nb of plan.newBrands) {
    if (!brandMap.has(nb.nameKey)) {
      const rec = { id: generateId(), name: nb.name, nameKey: nb.nameKey, ...(nb.brandCode ? { brandCode: nb.brandCode } : {}), createdAt: now, updatedAt: now };
      brandMap.set(nb.nameKey, rec);
      ops.push({ store: 'brands', op: 'put', value: rec });
    }
  }

  for (const nv of plan.newVariants) {
    const brand = brandMap.get(buildBrandKey(nv.brandName));
    if (!brand) continue;
    const drugClassId = ensureTax('drugClasses', classMap, nv.drugClass);
    const indicationId = ensureTax('indications', indMap, nv.indication);
    const imageId = await ensureImage(nv.imageFilename);
    ops.push({
      store: 'variants', op: 'put',
      value: {
        id: generateId(), brandId: brand.id, category: nv.category || 'drug',
        ...(nv.strength ? { strength: nv.strength } : {}),
        ...(nv.dosageForm ? { dosageForm: nv.dosageForm } : {}),
        ...(nv.activeIngredient ? { activeIngredient: nv.activeIngredient } : {}),
        ...(nv.broadCategory ? { broadCategory: nv.broadCategory } : {}),
        ...(drugClassId ? { drugClassId } : {}),
        ...(indicationId ? { indicationId } : {}),
        ...(imageId ? { imageId } : {}),
        ...(nv.forceComplete ? { forceComplete: true } : {}),
        refrigerated: Boolean(nv.refrigerated), source: 'import',
        activeDedupeKey: nv.dedupeKey, createdAt: now, updatedAt: now
      }
    });
  }

  for (const en of plan.enrichments) {
    const existing = variantById.get(en.existingId);
    if (!existing) continue;
    const patch = { ...existing, updatedAt: now };
    if (en.fields.activeIngredient) patch.activeIngredient = en.fields.activeIngredient;
    if (en.fields.broadCategory) patch.broadCategory = en.fields.broadCategory;
    if (en.fields.drugClass) patch.drugClassId = ensureTax('drugClasses', classMap, en.fields.drugClass);
    if (en.fields.indication) patch.indicationId = ensureTax('indications', indMap, en.fields.indication);
    if (en.fields.imageFilename) patch.imageId = await ensureImage(en.fields.imageFilename);
    if (en.fields.forceComplete) patch.forceComplete = true;
    ops.push({ store: 'variants', op: 'put', value: patch });
  }

  for (const cf of plan.conflicts) {
    if (cf.type !== 'VARIANT_FIELDS' || !acceptedConflictRows.has(cf.rowNum)) continue;
    const existing = variantById.get(cf.existingId);
    if (!existing) continue;
    const patch = { ...existing, updatedAt: now };
    for (const f of cf.fields) {
      if (f.field === 'activeIngredient') patch.activeIngredient = f.incoming;
      if (f.field === 'broadCategory') patch.broadCategory = f.incoming;
      if (f.field === 'drugClass') patch.drugClassId = ensureTax('drugClasses', classMap, f.incoming);
      if (f.field === 'indication') patch.indicationId = ensureTax('indications', indMap, f.incoming);
      if (f.field === 'refrigerated') patch.refrigerated = Boolean(f.incoming);
    }
    ops.push({ store: 'variants', op: 'put', value: patch });
  }

  ops.push({ store: 'auditLog', op: 'put', value: { id: generateId(), action: 'IMPORT_COMMIT', count: plan.newVariants.length + plan.enrichments.length, ts: now } });
  await runAtomicBatch(['brands', 'variants', 'drugClasses', 'indications', 'images', 'auditLog'], ops);
  return { ok: true, added: plan.newVariants.length, enriched: plan.enrichments.length };
}

export async function runHealthCheck() {
  const [brands, variants, images] = await Promise.all([getAll('brands'), getAll('variants'), getAll('images')]);
  const brandIds = new Set(brands.map((b) => b.id));
  const usedImgIds = new Set(variants.filter((v) => v.imageId).map((v) => v.imageId));
  const orphanImages = images.filter((im) => !usedImgIds.has(im.id));
  const brokenBrandRefs = variants.filter((v) => !brandIds.has(v.brandId));
  const missingImages = variants.filter((v) => !v.deletedAt && !v.imageId).length;
  return { orphanImages, brokenBrandRefs, missingImages, totalImages: images.length };
}

export async function cleanOrphanImages() {
  const { orphanImages } = await runHealthCheck();
  if (orphanImages.length === 0) return { ok: true, removed: 0 };
  const ops = orphanImages.map((im) => ({ store: 'images', op: 'delete', key: im.id }));
  await runAtomicBatch(['images'], ops);
  return { ok: true, removed: orphanImages.length };
}
