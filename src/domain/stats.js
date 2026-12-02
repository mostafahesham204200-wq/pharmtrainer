// @ts-check

function toLocalDayKey(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Compute consecutive local-day study streak ending today or yesterday.
 * @param {Array<{ ts: number }>} attempts
 * @param {number} now
 * @returns {number}
 */
export function computeStreak(attempts, now = Date.now()) {
  if (!attempts.length) return 0;
  const days = new Set(attempts.map((a) => toLocalDayKey(a.ts)));
  const DAY = 24 * 60 * 60 * 1000;
  let cursor = now;
  if (!days.has(toLocalDayKey(cursor))) {
    cursor -= DAY;
    if (!days.has(toLocalDayKey(cursor))) return 0;
  }
  let streak = 0;
  while (days.has(toLocalDayKey(cursor))) {
    streak++;
    cursor -= DAY;
  }
  return streak;
}

/**
 * Derive all Progress screen metrics from a single tested selector set.
 */
export function computeProgressStats({ attempts, cards, variants, classes, sessions, now = Date.now() }) {
  const totalAttempts = attempts.length;
  const correctAttempts = attempts.filter((a) => a.correct).length;
  const accuracy = totalAttempts ? Math.round((correctAttempts / totalAttempts) * 100) : 0;
  const dueToday = cards.filter((c) => c.due <= now).length;
  const streakDays = computeStreak(attempts, now);

  // Per-facet performance
  const facetMap = new Map();
  for (const a of attempts) {
    const f = a.facet || 'other';
    const cur = facetMap.get(f) || { facet: f, total: 0, correct: 0 };
    cur.total++;
    if (a.correct) cur.correct++;
    facetMap.set(f, cur);
  }
  const byFacet = Array.from(facetMap.values()).map((x) => ({
    ...x,
    accuracy: Math.round((x.correct / x.total) * 100)
  }));

  // Brand -> drugClass label lookup (unclassified grouped under "بدون تصنيف")
  const classLabelById = new Map(classes.map((c) => [c.id, c.label]));
  const brandClassMap = new Map();
  for (const v of variants) {
    if (v.deletedAt) continue;
    if (!brandClassMap.has(v.brandId) || v.drugClassId) {
      brandClassMap.set(v.brandId, v.drugClassId ? (classLabelById.get(v.drugClassId) || 'بدون تصنيف') : 'بدون تصنيف');
    }
  }

  const classStatsMap = new Map();
  for (const a of attempts) {
    const cls = brandClassMap.get(a.brandId) || 'بدون تصنيف';
    const cur = classStatsMap.get(cls) || { label: cls, total: 0, correct: 0 };
    cur.total++;
    if (a.correct) cur.correct++;
    classStatsMap.set(cls, cur);
  }
  const byClass = Array.from(classStatsMap.values())
    .map((x) => ({ ...x, accuracy: Math.round((x.correct / x.total) * 100) }))
    .sort((a, b) => b.total - a.total);

  // Repeated mistakes
  const mistakeMap = new Map();
  for (const a of attempts) {
    if (a.correct) continue;
    const key = a.brandNameSnapshot || a.brandId;
    mistakeMap.set(key, (mistakeMap.get(key) || 0) + 1);
  }
  const repeatedMistakes = Array.from(mistakeMap.entries())
    .map(([brandName, count]) => ({ brandName, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  // 7-day trend
  const DAY = 24 * 60 * 60 * 1000;
  const trend7d = [];
  for (let i = 6; i >= 0; i--) {
    const dayKey = toLocalDayKey(now - i * DAY);
    const dayAttempts = attempts.filter((a) => toLocalDayKey(a.ts) === dayKey);
    const dayCorrect = dayAttempts.filter((a) => a.correct).length;
    trend7d.push({
      day: dayKey.slice(5),
      total: dayAttempts.length,
      accuracy: dayAttempts.length ? Math.round((dayCorrect / dayAttempts.length) * 100) : 0
    });
  }

  // Recent completed sessions
  const recentSessions = sessions
    .filter((s) => s.status === 'completed' && Array.isArray(s.results) && s.results.length > 0)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 10)
    .map((s) => {
      const ok = s.results.filter((r) => r.correct).length;
      return {
        id: s.id,
        mode: s.mode,
        total: s.results.length,
        correct: ok,
        accuracy: Math.round((ok / s.results.length) * 100),
        ts: s.updatedAt || s.createdAt
      };
    });

  return {
    totalAttempts,
    correctAttempts,
    accuracy,
    dueToday,
    streakDays,
    byFacet,
    byClass,
    repeatedMistakes,
    trend7d,
    recentSessions
  };
}
