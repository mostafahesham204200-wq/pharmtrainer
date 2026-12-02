// @ts-check
import { getAll } from '../../data/db.js';
import { computeProgressStats } from '../../domain/stats.js';
import { MODES } from '../../domain/quiz.js';
import { esc as escapeHtml } from '../utils/html.js';

const MODE_LABELS = new Map(MODES.map((m) => [m.id, m.label]));
const FACET_LABELS = {
  ingredient: 'المادة الفعالة',
  visual: 'اختبار صورة العلبة',
  audio: 'التعرف السمعي',
  indication: 'الاسم ← الاستخدام',
  'reverse-indication': 'الاستخدام ← الاسم',
  class: 'التصنيف الدوائي',
  lasa: 'الأسماء المتشابهة (LASA)',
  refrigeration: 'أدوية الثلاجة',
  other: 'أخرى'
};

export async function renderStatsView() {
  const [attempts, cards, variants, classes, sessions] = await Promise.all([
    getAll('attempts'), getAll('cards'), getAll('variants'), getAll('drugClasses'), getAll('sessions')
  ]);

  const st = computeProgressStats({ attempts, cards, variants, classes, sessions, now: Date.now() });

  if (st.totalAttempts === 0) {
    return {
      html: `
        <section class="card" style="text-align:center;padding:28px 16px;">
          <h2 class="section-title">لا توجد إحصائيات بعد</h2>
          <p class="text-muted" style="margin:0 0 16px;">ابدأ أول جولة تدريب لتظهر هنا نسبة الدقة، السلسلة اليومية، ونقاط الضعف.</p>
          <button class="btn btn-primary" data-nav="training" type="button">ابدأ التدريب الآن</button>
        </section>
      `,
      bind: () => {}
    };
  }

  const maxDay = Math.max(1, ...st.trend7d.map((d) => d.total));

  const html = `
    <section class="stat-grid tabular">
      <div class="stat-tile"><div class="stat-val" style="color:var(--primary);">${st.accuracy}%</div><div class="stat-lbl">الدقة الكلية</div></div>
      <div class="stat-tile"><div class="stat-val">${st.streakDays}</div><div class="stat-lbl">أيام متتالية</div></div>
      <div class="stat-tile"><div class="stat-val" style="color:var(--ice);">${st.dueToday}</div><div class="stat-lbl">مستحق اليوم</div></div>
    </section>

    <section class="card">
      <h2 class="section-title">نشاط آخر 7 أيام (${st.totalAttempts} محاولة)</h2>
      <div class="trend-chart tabular">
        ${st.trend7d.map((d) => `
          <div class="trend-col">
            <div class="trend-bar-bg">
              <div class="trend-bar-fill" style="height:${Math.round((d.total / maxDay) * 100)}%;"></div>
            </div>
            <div class="trend-val">${d.total}</div>
            <div class="trend-lbl">${d.day}</div>
          </div>
        `).join('')}
      </div>
    </section>

    <section class="card">
      <h2 class="section-title">الأداء حسب نوع التدريب</h2>
      ${st.byFacet.map((f) => `
        <div class="bar-row">
          <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;">
            <span>${FACET_LABELS[f.facet] || f.facet}</span>
            <b class="tabular">${f.accuracy}% (${f.correct}/${f.total})</b>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${f.accuracy}%;"></div></div>
        </div>
      `).join('')}
    </section>

    <section class="card">
      <h2 class="section-title">الأداء حسب التصنيف الدوائي</h2>
      ${st.byClass.slice(0, 10).map((c) => `
        <div class="bar-row">
          <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;">
            <span class="${c.label === 'بدون تصنيف' ? '' : 'ltr'}">${escapeHtml(c.label)}</span>
            <b class="tabular">${c.accuracy}% (${c.correct}/${c.total})</b>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${c.accuracy}%;"></div></div>
        </div>
      `).join('')}
    </section>

    ${st.repeatedMistakes.length > 0 ? `
      <section class="card">
        <h2 class="section-title">أكثر الأدوية أخطاءً للمراجعة</h2>
        ${st.repeatedMistakes.map((m) => `
          <div class="detail-row">
            <bdi class="ltr" style="font-weight:700;">${escapeHtml(m.brandName)}</bdi>
            <span class="chip" style="background:var(--error-soft);color:var(--error);">${m.count} أخطاء</span>
          </div>
        `).join('')}
      </section>
    ` : ''}

    ${st.recentSessions.length > 0 ? `
      <section class="card">
        <h2 class="section-title">سجل الجلسات الأخيرة</h2>
        ${st.recentSessions.map((s) => `
          <div class="detail-row tabular">
            <div>
              <div style="font-weight:600;font-size:14px;">${escapeHtml(MODE_LABELS.get(s.mode) || s.mode)}</div>
              <div class="text-subtle" style="font-size:12px;">${new Date(s.ts).toLocaleDateString('ar-EG')}</div>
            </div>
            <b style="color:var(--primary);">${s.accuracy}% (${s.correct}/${s.total})</b>
          </div>
        `).join('')}
      </section>
    ` : ''}
  `;

  return { html, bind: () => {} };
}
