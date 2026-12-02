// @ts-check
import { normalizeSearch } from './normalize.js';

export function getMissingFields(variant) {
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
  let hi = 0;
  for (let ni = 0; ni < needle.length; ni++) {
    const idx = haystack.indexOf(needle[ni], hi);
    if (idx === -1) return false;
    hi = idx + 1;
  }
  return needle.length >= 3;
}

export function filterLibraryItems(items, opts = {}) {
  const q = normalizeSearch(opts.query || '');
  const filter = opts.filter || 'all';
  const category = opts.category || 'drug';
  const missingField = opts.missingField || '';

  const filtered = items.filter((item) => {
    const itemCat = item.category || 'drug';
    if (category !== 'all' && itemCat !== category) return false;
    if (filter === 'fridge' && !item.refrigerated) return false;
    if (filter === 'incomplete' && item.missing.length === 0) return false;
    if (missingField && !item.missing.includes(missingField)) return false;

    if (!q) return true;
    const fields = [
      item.brandName,
      item.brandCode || '',
      item.activeIngredient || '',
      item.drugClassLabel || '',
      item.indicationLabel || '',
      item.strength || '',
      item.dosageForm || ''
    ].map(normalizeSearch);

    return fields.some((f) => f.includes(q) || fuzzyIncludes(f, q));
  });

  return filtered.sort((a, b) => {
    const cmp = a.brandName.localeCompare(b.brandName, 'en', { sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return (a.strength || '').localeCompare(b.strength || '', 'en', { numeric: true });
  });
}
