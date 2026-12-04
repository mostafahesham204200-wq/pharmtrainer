// @ts-check
import { normalizeSearch } from './normalize.js';
import { editDistance } from './matcher.js';

export function getMissingFields(variant) {
  if (variant.forceComplete) return [];
  const missing = [];
  if (!variant.imageId) missing.push('image');
  if (!variant.activeIngredient) missing.push('ingredient');
  if (!variant.drugClassId) missing.push('class');
  if (!variant.indicationId) missing.push('indication');
  if (!variant.strength) missing.push('strength');
  if (!variant.dosageForm) missing.push('form');
  return missing;
}

export function fuzzyIncludes(haystack, needle) {
  if (!needle) return true;
  if (haystack.includes(needle)) return true;
  if (needle.length < 4) return false;
  const words = haystack.split(/\s+/).filter(Boolean);
  for (const w of words) {
    if (w.length < 3) continue;
    if (Math.abs(w.length - needle.length) <= 1 && editDistance(w, needle) <= 1) return true;
    if (w.length > needle.length && editDistance(w.slice(0, needle.length), needle) <= 1) return true;
  }
  return false;
}

export function filterLibraryItems(items, opts = {}) {
  const q = normalizeSearch(opts.query || '');
  const filter = opts.filter || 'all';
  const category = opts.category || 'drug';
  const missingField = opts.missingField || '';
  const broadCategory = opts.broadCategory || '';

  const qTokens = q ? q.split(/\s+/).filter(Boolean) : [];

  const filtered = items.filter((item) => {
    const itemCat = item.category || 'drug';
    if (category !== 'all' && itemCat !== category) return false;
    if (broadCategory && item.broadCategory !== broadCategory) return false;
    if (filter === 'fridge' && !item.refrigerated) return false;
    if (filter === 'incomplete' && item.missing.length === 0) return false;
    if (missingField && !item.missing.includes(missingField)) return false;

    if (!qTokens.length) return true;
    const fields = [
      item.brandName,
      item.brandCode || '',
      item.activeIngredient || '',
      item.drugClassLabel || '',
      item.broadCategory || '',
      item.indicationLabel || '',
      item.strength || '',
      item.dosageForm || ''
    ].map(normalizeSearch);

    // Direct substring match on any field, or every query token matched (substring or 1-typo word match)
    if (fields.some((f) => f.includes(q))) return true;
    return qTokens.every((tok) => fields.some((f) => f.includes(tok) || fuzzyIncludes(f, tok)));
  });

  return filtered.sort((a, b) => {
    const cmp = a.brandName.localeCompare(b.brandName, 'en', { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return (a.strength || '').localeCompare(b.strength || '', 'en', { numeric: true });
  });
}
