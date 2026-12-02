// @ts-check
import { normalizeText } from './normalize.js';
import { editDistance } from './matcher.js';

/**
 * Look-alike similarity of two brand names in [0, 1] (edit-distance ratio + shared prefix/suffix bonus).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function nameSimilarity(a, b) {
  const x = normalizeText(a);
  const y = normalizeText(b);
  const max = Math.max(x.length, y.length);
  if (!max) return 0;
  let s = 1 - editDistance(x, y) / max;
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  let q = 0;
  while (q < x.length - p && q < y.length - p && x[x.length - 1 - q] === y[y.length - 1 - q]) q++;
  if (p >= 3) s += 0.1;
  if (q >= 3) s += 0.05;
  return Math.min(1, s);
}

const ingredientTokens = (v) => normalizeText(v).split(/[^a-z\u0600-\u06ff0-9]+/).filter((t) => t.length > 2);

/**
 * True when two active-ingredient strings could be the same molecule
 * (e.g. "Diclofenac" vs "Diclofenac potassium"). Used to avoid offering a valid answer as a distractor.
 */
export function mayShareIngredient(a, b) {
  const ta = ingredientTokens(a);
  const tb = ingredientTokens(b);
  if (!ta.length || !tb.length) return true; // unknown ingredient: cannot prove they differ
  return ta.some((t) => tb.includes(t));
}

/**
 * Brands whose names look/sound like the target but are PROVABLY different drugs
 * (both ingredients known and sharing no ingredient word). One entry per brand name.
 * @param {any} target
 * @param {any[]} pool
 * @param {{ min?: number, limit?: number }} [opts]
 * @returns {Array<{ item: any, score: number }>}
 */
export function findLookalikes(target, pool, opts = {}) {
  const min = opts.min ?? 0.5;
  const limit = opts.limit ?? 3;
  if (!target.activeIngredient) return [];
  const targetName = normalizeText(target.brandName);
  const bestByBrand = new Map();
  for (const it of pool) {
    const name = normalizeText(it.brandName);
    if (!name || name === targetName || !it.activeIngredient) continue;
    if (mayShareIngredient(target.activeIngredient, it.activeIngredient)) continue;
    const score = nameSimilarity(target.brandName, it.brandName);
    if (score < min) continue;
    const cur = bestByBrand.get(name);
    if (!cur || score > cur.score) bestByBrand.set(name, { item: it, score });
  }
  return Array.from(bestByBrand.values()).sort((a, b) => b.score - a.score).slice(0, limit);
}
