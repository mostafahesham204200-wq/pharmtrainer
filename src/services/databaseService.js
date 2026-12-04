// @ts-check
import { getAll, getByIndex, runAtomicBatch } from '../data/db.js';
import { cleanOptionalField, generateId, normalizeText } from '../domain/normalize.js';
import { buildBrandKey, buildVariantDedupeKey, validateBrandCode } from '../domain/identity.js';
import { getMissingFields } from '../domain/search.js';
import { resolveBroadCategory, normalizeBroadCategory } from '../domain/categories.js';
import { processImageBytes } from './importService.js';
import { getSetting, setSetting } from '../data/repositories.js';

const DEDUPE_KEY_VERSION = 2; // v2: unit aliases (gm -> g, µg -> mcg) are normalised before comparison

/**
 * One-time migration: recompute activeDedupeKey for active variants after the normalisation rules
 * changed, so "1 gm" saved earlier still matches "1 g" on the next import.
 * On a collision the older key is kept (nothing is hidden or merged automatically).
 */
export async function rekeyVariantsIfNeeded() {
  if ((await getSetting('dedupeKeyVersion', 1)) >= DEDUPE_KEY_VERSION) return { changed: 0 };
  const [brands, variants] = await Promise.all([getAll('brands'), getAll('variants')]);
  const brandById = new Map(brands.map((b) => [b.id, b]));
  const taken = new Set(variants.filter((v) => !v.deletedAt).map((v) => v.activeDedupeKey));
  const ops = [];
  for (const v of variants) {
    if (v.deletedAt) continue;
    const brand = brandById.get(v.brandId);
    if (!brand) continue;
    const next = buildVariantDedupeKey(brand.name, v.strength, v.dosageForm);
    if (next === v.activeDedupeKey || taken.has(next)) continue;
    taken.delete(v.activeDedupeKey);
    taken.add(next);
    ops.push({ store: 'variants', op: 'put', value: { ...v, activeDedupeKey: next } });
  }
  if (ops.length) await runAtomicBatch(['variants'], ops);
  await setSetting('dedupeKeyVersion', DEDUPE_KEY_VERSION);
  return { changed: ops.length };
}

export async function getEnrichedLibrary() {
  const [brands, variants, classes, indications] = await Promise.all([
    getAll('brands'),
    getAll('variants'),
    getAll('drugClasses'),
    getAll('indications')
  ]);

  const brandMap = new Map(brands.map((b) => [b.id, b]));
  const classMap = new Map(classes.map((c) => [c.id, c]));
  const indMap = new Map(indications.map((i) => [i.id, i]));

  const items = variants
    .filter((v) => !v.deletedAt)
    .map((v) => {
      const brand = brandMap.get(v.brandId);
      if (!brand || brand.deletedAt) return null;
      const cls = v.drugClassId ? classMap.get(v.drugClassId) : null;
      const ind = v.indicationId ? indMap.get(v.indicationId) : null;
      const drugClassLabel = cls ? cls.label : undefined;
      const indicationLabel = ind ? ind.label : undefined;
      const broadCategory = resolveBroadCategory({
        broadCategory: v.broadCategory,
        drugClassLabel,
        dosageForm: v.dosageForm,
        indicationLabel,
        activeIngredient: v.activeIngredient
      });
      return {
        ...v,
        brandName: brand.name,
        category: v.category || 'drug',
        brandCode: brand.brandCode,
        drugClassLabel,
        indicationLabel,
        broadCategory,
        forceComplete: Boolean(v.forceComplete),
        missing: getMissingFields(v)
      };
    })
    .filter(Boolean);

  return { items, brands: brands.filter((b) => !b.deletedAt), classes, indications };
}

export async function saveVariant(input) {
  const brandName = (input.brandName || '').trim();
  if (!brandName) return { ok: false, error: 'الاسم التجاري (Brand Name) مطلوب.' };

  const now = Date.now();
  const [brands, variants, classes, indications] = await Promise.all([
    getAll('brands'),
    getAll('variants'),
    getAll('drugClasses'),
    getAll('indications')
  ]);

  const existing = input.id ? variants.find((v) => v.id === input.id) : null;
  const activeBrands = brands.filter((b) => !b.deletedAt);
  const codeClean = cleanOptionalField(input.brandCode).value;
  const bKey = buildBrandKey(brandName);
  const brandsForCodeCheck = existing
    ? activeBrands.map((b) => (b.nameKey === bKey && b.id === existing.brandId ? { ...b, brandCode: codeClean } : b))
    : activeBrands;
  const codeCheck = validateBrandCode(brandsForCodeCheck, brandName, codeClean);
  if (!codeCheck.ok) {
    const msg = codeCheck.reason === 'CODE_ON_OTHER_BRAND'
      ? `الكود (${codeClean}) مستخدم بالفعل لدواء آخر: ${codeCheck.conflictWith}`
      : `هذا البراند له كود آخر مسجل: ${codeCheck.conflictWith}`;
    return { ok: false, error: msg };
  }

  const strength = cleanOptionalField(input.strength).value;
  const dosageForm = cleanOptionalField(input.dosageForm).value;
  const activeIngredient = cleanOptionalField(input.activeIngredient).value;
  const classLabel = cleanOptionalField(input.drugClassLabel).value;
  const indLabel = cleanOptionalField(input.indicationLabel).value;
  const broadCat = normalizeBroadCategory(cleanOptionalField(input.broadCategory).value);

  const dedupeKey = buildVariantDedupeKey(brandName, strength, dosageForm);
  const dup = variants.find((v) => !v.deletedAt && v.activeDedupeKey === dedupeKey && v.id !== input.id);
  if (dup) {
    return { ok: false, error: 'يوجد صنف مطابق تماماً بنفس الاسم والتركيز والشكل الصيدلي.' };
  }

  const ops = [];
  let brand = activeBrands.find((b) => b.nameKey === bKey);
  if (!brand) {
    brand = { id: generateId(), name: brandName, nameKey: bKey, ...(codeClean ? { brandCode: codeClean } : {}), createdAt: now, updatedAt: now };
    ops.push({ store: 'brands', op: 'put', value: brand });
  } else if (existing && brand.id === existing.brandId && (brand.brandCode || undefined) !== codeClean) {
    const nextBrand = { ...brand, updatedAt: now };
    if (codeClean) nextBrand.brandCode = codeClean;
    else delete nextBrand.brandCode;
    brand = nextBrand;
    ops.push({ store: 'brands', op: 'put', value: brand });
  } else if (codeClean && !brand.brandCode) {
    brand = { ...brand, brandCode: codeClean, updatedAt: now };
    ops.push({ store: 'brands', op: 'put', value: brand });
  }

  let drugClassId;
  if (classLabel) {
    const cKey = normalizeText(classLabel);
    let cls = classes.find((c) => c.labelKey === cKey);
    if (!cls) {
      cls = { id: generateId(), label: classLabel, labelKey: cKey, aliases: [], createdAt: now, updatedAt: now };
      ops.push({ store: 'drugClasses', op: 'put', value: cls });
    }
    drugClassId = cls.id;
  }

  let indicationId;
  if (indLabel) {
    const iKey = normalizeText(indLabel);
    let ind = indications.find((i) => i.labelKey === iKey);
    if (!ind) {
      ind = { id: generateId(), label: indLabel, labelKey: iKey, aliases: [], createdAt: now, updatedAt: now };
      ops.push({ store: 'indications', op: 'put', value: ind });
    }
    indicationId = ind.id;
  }

  // Optional new/replacement picture (File from the form). The old image becomes an orphan
  // that the health check can clean up.
  let imageId = existing?.imageId;
  if (input.imageFile && input.imageFile.size > 0) {
    const bytes = new Uint8Array(await input.imageFile.arrayBuffer());
    const img = await processImageBytes(bytes, input.imageFile.name || 'upload');
    // images.sha256 is a UNIQUE index: reuse the stored picture if the same file was uploaded before.
    const same = await getByIndex('images', 'sha256', img.sha256);
    if (same) imageId = same.id;
    else {
      ops.push({ store: 'images', op: 'put', value: img });
      imageId = img.id;
    }
  }

  const forceComplete = input.forceComplete !== undefined ? Boolean(input.forceComplete) : Boolean(existing?.forceComplete);

  const variant = {
    id: existing ? existing.id : generateId(),
    brandId: brand.id,
    ...(strength ? { strength } : {}),
    ...(dosageForm ? { dosageForm } : {}),
    ...(activeIngredient ? { activeIngredient } : {}),
    ...(drugClassId ? { drugClassId } : {}),
    ...(indicationId ? { indicationId } : {}),
    ...(broadCat ? { broadCategory: broadCat } : {}),
    ...(imageId ? { imageId } : {}),
    category: input.category === 'cosmetic' ? 'cosmetic' : 'drug',
    refrigerated: Boolean(input.refrigerated),
    forceComplete,
    source: existing ? existing.source : 'manual',
    activeDedupeKey: dedupeKey,
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now
  };

  ops.push({ store: 'variants', op: 'put', value: variant });
  ops.push({ store: 'auditLog', op: 'put', value: { id: generateId(), action: existing ? 'EDIT_VARIANT' : 'ADD_VARIANT', targetId: variant.id, ts: now } });

  await runAtomicBatch(['brands', 'variants', 'drugClasses', 'indications', 'images', 'auditLog'], ops);
  return { ok: true, data: variant };
}

export async function setVariantForceComplete(variantId, forceComplete) {
  const variants = await getAll('variants');
  const v = variants.find((x) => x.id === variantId && !x.deletedAt);
  if (!v) return { ok: false, error: 'الصنف غير موجود.' };
  const now = Date.now();
  const updated = { ...v, forceComplete: Boolean(forceComplete), updatedAt: now };
  await runAtomicBatch(['variants', 'auditLog'], [
    { store: 'variants', op: 'put', value: updated },
    { store: 'auditLog', op: 'put', value: { id: generateId(), action: 'TOGGLE_FORCE_COMPLETE', targetId: variantId, ts: now } }
  ]);
  return { ok: true, data: updated };
}

export async function softDeleteVariant(variantId) {
  const variants = await getAll('variants');
  const v = variants.find((x) => x.id === variantId);
  if (!v) return { ok: false, error: 'الصنف غير موجود.' };

  const now = Date.now();
  const updated = { ...v, deletedAt: now, activeDedupeKey: `trash:${v.id}:${now}`, updatedAt: now };
  await runAtomicBatch(['variants', 'auditLog'], [
    { store: 'variants', op: 'put', value: updated },
    { store: 'auditLog', op: 'put', value: { id: generateId(), action: 'SOFT_DELETE', targetId: v.id, ts: now } }
  ]);
  return { ok: true, data: updated };
}

export async function restoreVariant(variantId) {
  const [brands, variants] = await Promise.all([getAll('brands'), getAll('variants')]);
  const v = variants.find((x) => x.id === variantId);
  if (!v) return { ok: false, error: 'الصنف غير موجود في سلة المهملات.' };
  const brand = brands.find((b) => b.id === v.brandId);
  if (!brand) return { ok: false, error: 'البراند الأصلي غير موجود.' };

  const newKey = buildVariantDedupeKey(brand.name, v.strength, v.dosageForm);
  const conflict = variants.find((x) => !x.deletedAt && x.activeDedupeKey === newKey);
  if (conflict) return { ok: false, error: 'لا يمكن الاستعادة: يوجد صنف نشط بنفس الاسم والتركيز والشكل.' };

  const now = Date.now();
  const restored = { ...v, activeDedupeKey: newKey, updatedAt: now };
  delete restored.deletedAt;

  await runAtomicBatch(['variants', 'auditLog'], [
    { store: 'variants', op: 'put', value: restored },
    { store: 'auditLog', op: 'put', value: { id: generateId(), action: 'RESTORE_VARIANT', targetId: v.id, ts: now } }
  ]);
  return { ok: true, data: restored };
}

export async function permanentDeleteVariant(variantId) {
  const now = Date.now();
  await runAtomicBatch(['variants', 'auditLog'], [
    { store: 'variants', op: 'delete', key: variantId },
    { store: 'auditLog', op: 'put', value: { id: generateId(), action: 'PERM_DELETE', targetId: variantId, ts: now } }
  ]);
  return { ok: true };
}

export async function getTrashItems() {
  const [brands, variants] = await Promise.all([getAll('brands'), getAll('variants')]);
  const brandMap = new Map(brands.map((b) => [b.id, b]));
  return variants
    .filter((v) => Boolean(v.deletedAt))
    .map((v) => ({ ...v, brandName: brandMap.get(v.brandId)?.name || 'Unknown' }))
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
}

export async function renameTaxonomy(store, id, newLabel) {
  const clean = newLabel.trim();
  if (!clean) return { ok: false, error: 'الاسم الجديد مطلوب.' };
  const list = await getAll(store);
  const target = list.find((x) => x.id === id);
  if (!target) return { ok: false, error: 'العنصر غير موجود.' };
  const newKey = normalizeText(clean);
  if (list.some((x) => x.id !== id && x.labelKey === newKey)) {
    return { ok: false, error: 'يوجد تصنيف آخر بنفس الاسم بالفعل.' };
  }
  const now = Date.now();
  await runAtomicBatch([store, 'auditLog'], [
    { store, op: 'put', value: { ...target, label: clean, labelKey: newKey, updatedAt: now } },
    { store: 'auditLog', op: 'put', value: { id: generateId(), action: 'RENAME_TAXONOMY', targetId: id, ts: now } }
  ]);
  return { ok: true };
}
