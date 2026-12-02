// @ts-check
import { normalizeText } from './normalize.js';
import { editDistance } from './matcher.js';
import { findLookalikes } from './lasa.js';

export const MODES = [
  { id: 'active_ingredient', label: 'المادة الفعالة (Active Ingredient)', facet: 'ingredient', requires: ['activeIngredient'] },
  { id: 'drug_class', label: 'التصنيف الدوائي (Class)', facet: 'class', requires: ['drugClassLabel'] },
  { id: 'brand_to_indication', label: 'من الاسم إلى الاستخدام', facet: 'indication', requires: ['indicationLabel'] },
  { id: 'indication_to_brand', label: 'من الاستخدام إلى الاسم', facet: 'reverse-indication', requires: ['indicationLabel'] },
  { id: 'image', label: 'اختبار صورة العلبة (مادة فعالة / استخدام)', facet: 'visual', requires: ['imageId'] },
  { id: 'audio', label: 'التعرف السمعي (نطق)', facet: 'audio', requires: [] },
  { id: 'lasa', label: 'تفريق الأسماء المتشابهة (LASA)', facet: 'lasa', requires: ['activeIngredient'] },
  { id: 'refrigerated', label: 'أدوية الثلاجة', facet: 'refrigeration', requires: [] },
  { id: 'weakness', label: 'نقاط الضعف والمراجعة', facet: 'mixed', requires: [] },
  { id: 'mixed', label: 'تدريب مختلط', facet: 'mixed', requires: [] }
];

function shuffle(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Check eligibility of items for a given mode (Rule 4A).
 */
export function checkEligibility(items, mode, opts = {}) {
  const category = opts.category || 'drug';
  const classFilter = opts.classFilter || '';

  const scoped = items.filter((it) => {
    if ((it.category || 'drug') !== category) return false;
    if (classFilter && it.drugClassLabel !== classFilter) return false;
    return true;
  });

  const eligible = scoped.filter((it) => {
    if (mode === 'active_ingredient') return Boolean(it.activeIngredient);
    if (mode === 'image') return Boolean(it.imageId && (it.activeIngredient || it.indicationLabel));
    if (mode === 'brand_to_indication' || mode === 'indication_to_brand') return Boolean(it.indicationLabel);
    if (mode === 'drug_class') return Boolean(it.drugClassLabel);
    if (mode === 'lasa') return findLookalikes(it, scoped, { limit: 1 }).length > 0;
    return true; // audio, refrigerated, weakness, mixed
  });

  return {
    totalInScope: scoped.length,
    scoped,
    eligible,
    excludedCount: scoped.length - eligible.length
  };
}

/**
 * Pick smart look-alike or same-class distractors that are provably NOT valid answers.
 */
function pickSmartDistractors(target, pool, getValue, count, rng) {
  const targetNorm = normalizeText(getValue(target));
  const seen = new Set([targetNorm]);
  const candidates = [];

  for (const item of pool) {
    const val = getValue(item);
    if (!val) continue;
    const norm = normalizeText(val);
    if (seen.has(norm)) continue;
    seen.add(norm);
    const sameClass = target.drugClassLabel && item.drugClassLabel === target.drugClassLabel ? 0 : 1;
    const dist = editDistance(target.brandName, item.brandName);
    candidates.push({ val, score: sameClass * 10 + dist + rng() * 2 });
  }

  candidates.sort((a, b) => a.score - b.score);
  return candidates.slice(0, count).map((c) => c.val);
}

/**
 * Build a single question for a specific mode. Returns null if unambiguous question cannot be built.
 * Note: Package-image questions NEVER ask for the Brand Name (which is printed on the box).
 * Questions about a drug's Class, Indication, Active Ingredient, or Refrigeration attach `imageId`
 * alongside `brandName` so the learner visually associates the package with its clinical info.
 */
function buildQuestion(item, mode, pool, rng) {
  if (mode === 'refrigerated') {
    return {
      id: `${item.id}:ref`,
      mode,
      facet: 'refrigeration',
      kind: 'mcq',
      variantId: item.id,
      brandId: item.brandId,
      brandName: item.brandName,
      ...(item.imageId ? { imageId: item.imageId } : {}),
      subtitle: [item.strength, item.dosageForm].filter(Boolean).join(' · '),
      prompt: 'هل يتطلب هذا الصنف الحفظ في الثلاجة؟',
      options: ['نعم — يحفظ في الثلاجة', 'لا — درجة حرارة الغرفة'],
      answer: item.refrigerated ? 'نعم — يحفظ في الثلاجة' : 'لا — درجة حرارة الغرفة'
    };
  }

  if (mode === 'audio') {
    return {
      id: `${item.id}:audio`,
      mode,
      facet: 'audio',
      kind: 'audio_type',
      variantId: item.id,
      brandId: item.brandId,
      brandName: item.brandName,
      subtitle: [item.strength, item.dosageForm].filter(Boolean).join(' · '),
      prompt: 'استمع للنطق واكتب الاسم التجاري الصحيح:',
      answer: item.brandName
    };
  }

  if (mode === 'active_ingredient') {
    if (!item.activeIngredient) return null;
    const safePool = pool.filter((x) => normalizeText(x.brandName) !== normalizeText(item.brandName));
    const distractors = pickSmartDistractors(item, safePool, (x) => x.activeIngredient, 3, rng);
    if (distractors.length < 1) return null;
    return {
      id: `${item.id}:ing`,
      mode,
      facet: 'ingredient',
      kind: 'mcq',
      variantId: item.id,
      brandId: item.brandId,
      brandName: item.brandName,
      ...(item.imageId ? { imageId: item.imageId } : {}),
      subtitle: [item.strength, item.dosageForm].filter(Boolean).join(' · '),
      prompt: 'ما هي المادة الفعالة (Active Ingredient) لهذا الصنف؟',
      options: shuffle([item.activeIngredient, ...distractors], rng),
      answer: item.activeIngredient
    };
  }

  if (mode === 'image') {
    if (!item.imageId) return null;
    const safePool = pool.filter((x) => normalizeText(x.brandName) !== normalizeText(item.brandName));
    const ingDistractors = item.activeIngredient
      ? pickSmartDistractors(item, safePool, (x) => x.activeIngredient, 3, rng)
      : [];
    const indDistractors = item.indicationLabel
      ? pickSmartDistractors(item, safePool, (x) => x.indicationLabel, 3, rng)
      : [];

    /** @type {Array<'ingredient' | 'indication'>} */
    const choices = [];
    if (item.activeIngredient && ingDistractors.length >= 1) choices.push('ingredient');
    if (item.indicationLabel && indDistractors.length >= 1) choices.push('indication');
    if (choices.length === 0) return null;

    const ask = choices[Math.floor(rng() * choices.length)];
    if (ask === 'ingredient') {
      return {
        id: `${item.id}:img:ing`,
        mode,
        facet: 'visual',
        kind: 'mcq',
        imageOnly: true,
        variantId: item.id,
        brandId: item.brandId,
        brandName: item.brandName,
        imageId: item.imageId,
        prompt: 'من صورة العبوة الظاهرة: ما هي المادة الفعالة (Active Ingredient) لهذا الدواء؟',
        options: shuffle([item.activeIngredient, ...ingDistractors], rng),
        answer: item.activeIngredient
      };
    }
    return {
      id: `${item.id}:img:ind`,
      mode,
      facet: 'visual',
      kind: 'mcq',
      imageOnly: true,
      variantId: item.id,
      brandId: item.brandId,
      brandName: item.brandName,
      imageId: item.imageId,
      prompt: 'من صورة العبوة الظاهرة: ما هو الاستخدام الرئيسي (Primary Indication) لهذا الدواء؟',
      options: shuffle([item.indicationLabel, ...indDistractors], rng),
      answer: item.indicationLabel
    };
  }

  if (mode === 'drug_class') {
    if (!item.drugClassLabel) return null;
    // Exclude items sharing same brand to avoid ambiguity
    const safePool = pool.filter((x) => normalizeText(x.brandName) !== normalizeText(item.brandName));
    const distractors = pickSmartDistractors(item, safePool, (x) => x.drugClassLabel, 3, rng);
    if (distractors.length < 1) return null;
    return {
      id: `${item.id}:cls`,
      mode,
      facet: 'class',
      kind: 'mcq',
      variantId: item.id,
      brandId: item.brandId,
      brandName: item.brandName,
      ...(item.imageId ? { imageId: item.imageId } : {}),
      subtitle: [item.strength, item.dosageForm].filter(Boolean).join(' · '),
      prompt: 'ما هو التصنيف الدوائي (Drug Class) لهذا الصنف؟',
      options: shuffle([item.drugClassLabel, ...distractors], rng),
      answer: item.drugClassLabel
    };
  }

  if (mode === 'brand_to_indication') {
    if (!item.indicationLabel) return null;
    const safePool = pool.filter((x) => normalizeText(x.brandName) !== normalizeText(item.brandName));
    const distractors = pickSmartDistractors(item, safePool, (x) => x.indicationLabel, 3, rng);
    if (distractors.length < 1) return null;
    return {
      id: `${item.id}:ind`,
      mode,
      facet: 'indication',
      kind: 'mcq',
      variantId: item.id,
      brandId: item.brandId,
      brandName: item.brandName,
      ...(item.imageId ? { imageId: item.imageId } : {}),
      subtitle: [item.strength, item.dosageForm].filter(Boolean).join(' · '),
      prompt: 'ما هو الاستخدام الرئيسي (Primary Indication) لهذا الصنف؟',
      options: shuffle([item.indicationLabel, ...distractors], rng),
      answer: item.indicationLabel
    };
  }

  if (mode === 'lasa') {
    // Look-alike/sound-alike drill: pick the brand that matches the ingredient among similar names
    // of provably different drugs. The ingredient is the subject so the brand name is never leaked.
    const alikes = findLookalikes(item, pool);
    if (alikes.length < 1) return null;
    return {
      id: `${item.id}:lasa`,
      mode,
      facet: 'lasa',
      kind: 'mcq',
      variantId: item.id,
      brandId: item.brandId,
      brandName: item.brandName,
      subject: item.activeIngredient,
      subtitle: [item.strength, item.dosageForm].filter(Boolean).join(' · '),
      prompt: 'أي اسم من هذه الأسماء المتشابهة هو الدواء ذو المادة الفعالة التالية؟',
      options: shuffle([item.brandName, ...alikes.map((a) => a.item.brandName)], rng),
      answer: item.brandName
    };
  }

  if (mode === 'indication_to_brand') {
    if (!item.indicationLabel) return null;
    const indKey = normalizeText(item.indicationLabel);
    const matchingBrands = Array.from(
      new Set(pool.filter((x) => normalizeText(x.indicationLabel) === indKey).map((x) => x.brandName))
    );
    return {
      id: `${indKey}:rev`,
      mode,
      facet: 'reverse-indication',
      kind: 'set_input',
      variantId: item.id,
      brandId: item.brandId,
      brandName: matchingBrands[0],
      indicationLabel: item.indicationLabel,
      prompt: 'اذكر الأسماء التجارية المسجلة في مكتبتك لهذا الاستخدام:',
      expectedBrands: matchingBrands,
      answer: matchingBrands.join('، ')
    };
  }

  return null;
}

/**
 * Generate a deterministic batch of quiz questions.
 */
export function generateQuizBatch(items, opts = {}) {
  const mode = opts.mode || 'drug_class';
  const batchSize = opts.batchSize || 10;
  const rng = opts.rng || Math.random;
  const cards = opts.cards || [];
  const now = opts.now || Date.now();

  const { eligible, scoped, excludedCount, totalInScope } = checkEligibility(items, mode, opts);
  if (eligible.length === 0) {
    return { questions: [], excludedCount, totalInScope, skippedCount: 0 };
  }

  let ordered = shuffle(eligible, rng);

  // For weakness mode, prioritize due cards and cards with highest lapses
  if (mode === 'weakness') {
    const dueMap = new Map();
    for (const c of cards) {
      const score = (c.due <= now ? 100 : 0) + (c.lapses || 0) * 10;
      dueMap.set(c.brandId, Math.max(dueMap.get(c.brandId) || 0, score));
    }
    ordered.sort((a, b) => (dueMap.get(b.brandId) || 0) - (dueMap.get(a.brandId) || 0));
  }

  const questions = [];
  const seenKeys = new Set();
  let skippedCount = 0;

  for (const item of ordered) {
    if (questions.length >= batchSize) break;
    if (mode === 'mixed' || mode === 'weakness') {
      const availModes = shuffle([
        'audio',
        'refrigerated',
        ...(item.activeIngredient ? ['active_ingredient'] : []),
        ...(item.drugClassLabel ? ['drug_class'] : []),
        ...(item.indicationLabel ? ['brand_to_indication'] : []),
        ...(item.imageId && (item.activeIngredient || item.indicationLabel) ? ['image'] : []),
        ...(findLookalikes(item, scoped, { limit: 1 }).length > 0 ? ['lasa'] : [])
      ], rng);
      let q = null;
      for (const m of availModes) {
        const cand = buildQuestion(item, m, scoped, rng);
        if (cand && !seenKeys.has(cand.id)) { q = cand; break; }
      }
      if (!q) { skippedCount++; continue; }
      seenKeys.add(q.id);
      questions.push(q);
      continue;
    }

    const q = buildQuestion(item, mode, scoped, rng);
    if (!q || seenKeys.has(q.id)) {
      skippedCount++;
      continue;
    }
    seenKeys.add(q.id);
    questions.push(q);
  }

  return { questions, excludedCount, totalInScope, skippedCount };
}
