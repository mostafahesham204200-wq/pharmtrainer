// @ts-check
import { cleanOptionalField, normalizeText } from './normalize.js';
import { buildBrandKey, buildVariantDedupeKey, validateBrandCode } from './identity.js';
import { normalizeBroadCategory } from './categories.js';

const HEADER_MAP = {
  'medicine id': 'brandCode', 'brand code': 'brandCode', 'id': 'brandCode',
  'brand name': 'brandName', 'brand': 'brandName', 'name': 'brandName',
  'strength': 'strength', 'concentration': 'strength',
  'dosage form': 'dosageForm', 'form': 'dosageForm',
  'active ingredient': 'activeIngredient', 'ingredient': 'activeIngredient',
  'drug class': 'drugClass', 'class': 'drugClass',
  'broad category': 'broadCategory', 'broadcategory': 'broadCategory', 'main category': 'broadCategory', 'therapeutic group': 'broadCategory', 'group': 'broadCategory',
  'primary indication': 'indication', 'indication': 'indication',
  'refrigeration required': 'refrigerated', 'refrigerated': 'refrigerated', 'fridge': 'refrigerated',
  'force complete': 'forceComplete', 'forcecomplete': 'forceComplete', 'manual complete': 'forceComplete',
  'image filename': 'imageFilename', 'image': 'imageFilename',
  'category': 'category'
};

function mapRowHeaders(rawRow) {
  const out = {};
  for (const [k, v] of Object.entries(rawRow)) {
    const mapped = HEADER_MAP[normalizeText(k)];
    if (mapped) out[mapped] = v;
  }
  return out;
}

function parseRefrigerated(val) {
  const n = normalizeText(val);
  if (['yes', 'y', 'true', '1', 'نعم'].includes(n)) return { ok: true, value: true };
  if (['no', 'n', 'false', '0', 'لا'].includes(n)) return { ok: true, value: false };
  return { ok: false, value: false };
}

function parseOptionalBool(val) {
  const n = normalizeText(val);
  if (!n) return undefined;
  if (['yes', 'y', 'true', '1', 'نعم'].includes(n)) return true;
  if (['no', 'n', 'false', '0', 'لا'].includes(n)) return false;
  return undefined;
}

export function planImport(rawRows, currentDb, opts = {}) {
  const defaultCategory = opts.defaultCategory || 'drug';
  const availImgs = opts.availableImageNames || new Set();

  const activeBrands = currentDb.brands.filter((b) => !b.deletedAt);
  const activeVariants = currentDb.variants.filter((v) => !v.deletedAt);
  const classMap = new Map(currentDb.classes.map((c) => [c.id, c.label]));
  const indMap = new Map(currentDb.indications.map((i) => [i.id, i.label]));

  const brandByKey = new Map(activeBrands.map((b) => [b.nameKey, b]));
  const variantByKey = new Map(activeVariants.map((v) => [v.activeDedupeKey, v]));
  const seenInBatch = new Set();

  const plan = {
    newBrands: [], newVariants: [], enrichments: [], conflicts: [],
    duplicatesSkipped: 0, rejected: [], convertedEmptyCount: 0, unmatchedImages: []
  };

  const workingBrands = [...activeBrands];

  rawRows.forEach((raw, idx) => {
    const rowNum = idx + 2;
    const r = mapRowHeaders(raw);
    const brandName = (r.brandName || '').trim();
    if (!brandName) {
      plan.rejected.push({ rowNum, reason: 'الاسم التجاري (Brand Name) فارغ.' });
      return;
    }

    const refCheck = parseRefrigerated(r.refrigerated);
    if (!refCheck.ok) {
      plan.rejected.push({ rowNum, brandName, reason: 'حقل الثلاجة (Refrigeration Required) يجب أن يكون Yes أو No.' });
      return;
    }

    const optFields = ['brandCode', 'strength', 'dosageForm', 'activeIngredient', 'drugClass', 'broadCategory', 'indication', 'imageFilename'];
    const clean = {};
    for (const f of optFields) {
      const res = cleanOptionalField(r[f]);
      clean[f] = res.value;
      if (res.convertedEmpty) plan.convertedEmptyCount++;
    }
    clean.broadCategory = normalizeBroadCategory(clean.broadCategory);
    const forceComplete = parseOptionalBool(r.forceComplete);

    const catRaw = normalizeText(r.category);
    const category = catRaw === 'cosmetic' || catRaw === 'cosmetics' ? 'cosmetic' : defaultCategory;

    if (clean.imageFilename && availImgs.size > 0 && !availImgs.has(clean.imageFilename.toLowerCase())) {
      plan.unmatchedImages.push({ rowNum, brandName, imageFilename: clean.imageFilename });
    }

    const codeCheck = validateBrandCode(workingBrands, brandName, clean.brandCode);
    if (!codeCheck.ok) {
      plan.conflicts.push({
        rowNum, type: 'BRAND_CODE', brandName,
        existing: codeCheck.conflictWith, incoming: clean.brandCode,
        reason: codeCheck.reason === 'CODE_ON_OTHER_BRAND' ? 'الكود مستخدم لبراند آخر' : 'البراند له كود آخر مسجل'
      });
      return;
    }

    const bKey = buildBrandKey(brandName);
    if (!brandByKey.has(bKey)) {
      const nb = { name: brandName, nameKey: bKey, brandCode: clean.brandCode };
      brandByKey.set(bKey, nb);
      workingBrands.push(nb);
      plan.newBrands.push(nb);
    }

    const dedupeKey = buildVariantDedupeKey(brandName, clean.strength, clean.dosageForm);
    if (seenInBatch.has(dedupeKey)) {
      plan.duplicatesSkipped++;
      return;
    }
    seenInBatch.add(dedupeKey);

    const existing = variantByKey.get(dedupeKey);
    const incomingObj = {
      rowNum, brandName, brandCode: clean.brandCode,
      strength: clean.strength, dosageForm: clean.dosageForm,
      activeIngredient: clean.activeIngredient,
      drugClass: clean.drugClass, broadCategory: clean.broadCategory, indication: clean.indication,
      refrigerated: refCheck.value, ...(forceComplete !== undefined ? { forceComplete } : {}),
      imageFilename: clean.imageFilename,
      category, dedupeKey
    };

    if (!existing) {
      plan.newVariants.push(incomingObj);
      return;
    }

    const existingClass = existing.drugClassId ? classMap.get(existing.drugClassId) : undefined;
    const existingInd = existing.indicationId ? indMap.get(existing.indicationId) : undefined;
    const fieldsToCheck = [
      { key: 'activeIngredient', cur: existing.activeIngredient, inc: clean.activeIngredient },
      { key: 'drugClass', cur: existingClass, inc: clean.drugClass },
      { key: 'broadCategory', cur: existing.broadCategory, inc: clean.broadCategory },
      { key: 'indication', cur: existingInd, inc: clean.indication },
      { key: 'refrigerated', cur: existing.refrigerated, inc: refCheck.value }
    ];

    const enrichFields = {};
    const conflictFields = [];

    for (const fc of fieldsToCheck) {
      if (fc.inc === undefined) continue;
      if (fc.cur === undefined) {
        enrichFields[fc.key] = fc.inc;
      } else if (normalizeText(String(fc.cur)) !== normalizeText(String(fc.inc))) {
        conflictFields.push({ field: fc.key, existing: fc.cur, incoming: fc.inc });
      }
    }

    if (clean.imageFilename && !existing.imageId) enrichFields.imageFilename = clean.imageFilename;
    if (forceComplete && !existing.forceComplete) enrichFields.forceComplete = true;

    if (conflictFields.length > 0) {
      plan.conflicts.push({ rowNum, type: 'VARIANT_FIELDS', brandName, existingId: existing.id, fields: conflictFields, incoming: incomingObj });
    } else if (Object.keys(enrichFields).length > 0) {
      plan.enrichments.push({ rowNum, brandName, existingId: existing.id, fields: enrichFields });
    } else {
      plan.duplicatesSkipped++;
    }
  });

  return plan;
}
