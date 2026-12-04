// @ts-check
import { normalizeText } from './normalize.js';
import { editDistance } from './matcher.js';

const MODIFIER_SUFFIXES = new Set([
  'sr', 'xr', 'mr', 'er', 'cr', 'la', 'xl', 'dr', 'ec', 'od', 'ds',
  'plus', 'forte', 'extra', 'advance', 'advanced', 'max', 'junior', 'pediatric',
  'solostar', 'flexpen', 'kwikpen', 'penfill', 'turbuhaler', 'diskus', 'evohaler', 'respimat'
]);

function extractStem(name) {
  const words = normalizeText(name)
    .split(/[^a-z\u0600-\u06ff0-9]+/)
    .filter((w) => w && !MODIFIER_SUFFIXES.has(w) && !/^\d+$/.test(w));
  return words[0] || normalizeText(name);
}

function pairSimilarity(x, y) {
  const max = Math.max(x.length, y.length);
  if (!max) return 0;
  const dist = editDistance(x, y);
  let s = 1 - dist / max;
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  let q = 0;
  while (q < x.length - p && q < y.length - p && x[x.length - 1 - q] === y[y.length - 1 - q]) q++;
  if (p >= 4) s = Math.max(s + 0.14, 0.58);
  else if (p >= 3) {
    s += 0.12;
    if (dist <= Math.ceil(max * 0.65)) s = Math.max(s, 0.52);
  }
  if (q >= 3) s += 0.05;
  if (max >= 5 && dist <= 2) s = Math.max(s, 0.55);
  return Math.min(1, s);
}

/**
 * Look-alike similarity of two brand names in [0, 1] (edit-distance ratio + shared prefix/suffix bonus,
 * evaluated on both the full name and primary brand stem).
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function nameSimilarity(a, b) {
  const x = normalizeText(a);
  const y = normalizeText(b);
  if (!x || !y) return 0;
  const full = pairSimilarity(x, y);
  const sx = extractStem(a);
  const sy = extractStem(b);
  const stem = sx && sy && sx !== sy && sx.length >= 4 && sy.length >= 4 ? pairSimilarity(sx, sy) : 0;
  return Math.max(full, stem);
}

const ingredientTokens = (v) => normalizeText(v).split(/[^a-z\u0600-\u06ff0-9]+/).filter((t) => t.length > 2);

/**
 * True when two active-ingredient strings could be the same molecule
 * (e.g. "Diclofenac" vs "Diclofenac potassium"). Used to avoid offering a valid answer as a distractor.
 */
export function mayShareIngredient(a, b) {
  const ta = ingredientTokens(a);
  const tb = ingredientTokens(b);
  if (!ta.length || !tb.length) return true; // unknown ingredient: cannot prove they differ via ingredient alone
  return ta.some((t) => tb.includes(t));
}

function areProvablyDifferentDrugs(a, b) {
  if (a.activeIngredient && b.activeIngredient) {
    return !mayShareIngredient(a.activeIngredient, b.activeIngredient);
  }
  // Fallback when activeIngredient was omitted (e.g. forceComplete multi-component brand) but both have distinct class/indication
  if (a.indicationLabel && b.indicationLabel && a.drugClassLabel && b.drugClassLabel) {
    return (
      normalizeText(a.indicationLabel) !== normalizeText(b.indicationLabel) &&
      normalizeText(a.drugClassLabel) !== normalizeText(b.drugClassLabel)
    );
  }
  return false;
}

/**
 * Brands whose names look/sound like the target but are PROVABLY different drugs.
 * Automatically generates look-alike pairs from brand names in the DB even when no LASA column is filled.
 * @param {any} target
 * @param {any[]} pool
 * @param {{ min?: number, limit?: number }} [opts]
 * @returns {Array<{ item: any, score: number }>}
 */
export function findLookalikes(target, pool, opts = {}) {
  const min = opts.min ?? 0.5;
  const limit = opts.limit ?? 3;
  if (!target.activeIngredient && !(target.indicationLabel && target.drugClassLabel)) return [];
  const targetName = normalizeText(target.brandName);
  const targetStem = extractStem(target.brandName);
  const bestByBrand = new Map();
  for (const it of pool) {
    const name = normalizeText(it.brandName);
    if (!name || name === targetName) continue;
    // Never pair two strengths/forms of the same root brand (e.g. "Augmentin" vs "Augmentin ES")
    if (targetStem.length >= 4 && extractStem(it.brandName) === targetStem) continue;
    if (!areProvablyDifferentDrugs(target, it)) continue;
    const score = nameSimilarity(target.brandName, it.brandName);
    if (score < min) continue;
    const cur = bestByBrand.get(name);
    if (!cur || score > cur.score) bestByBrand.set(name, { item: it, score });
  }
  return Array.from(bestByBrand.values()).sort((a, b) => b.score - a.score).slice(0, limit);
}
