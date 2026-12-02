// @ts-check
import { startTrainingBatch } from '../../services/trainingService.js';
import { esc as escapeHtml } from '../utils/html.js';
import { trState } from './trainingState.js';

/** End-of-round summary with the list of mistakes. */
export function renderSummaryView(onRerender) {
  const res = trState.lastSummary.results;
  const correctCount = res.filter((r) => r.correct).length;
  const pct = res.length ? Math.round((correctCount / res.length) * 100) : 0;
  const mistakes = res.filter((r) => !r.correct);

  const html = `
    <section class="card" style="text-align:center;">
      <h2 class="section-title">ملخص جولة التدريب</h2>
      <div class="tabular" style="font-size:40px;font-weight:800;color:var(--primary);margin:8px 0;">${pct}%</div>
      <p class="text-muted tabular" style="margin:0 0 16px;">أجبت بشكل صحيح على ${correctCount} من ${res.length} أسئلة</p>
      <div class="btn-row">
        <button class="btn btn-primary" style="flex:1;" id="btn-next-batch" type="button">جولة جديدة</button>
        <button class="btn btn-ghost" id="btn-back-setup" type="button">تغيير الوضع</button>
      </div>
    </section>
    ${mistakes.length > 0 ? `
      <section class="card">
        <h3 class="section-title">الأخطاء للمراجعة (${mistakes.length})</h3>
        ${mistakes.map((m) => `
          <div class="detail-row" style="flex-direction:column;align-items:flex-start;gap:4px;">
            <bdi class="ltr" style="font-weight:700;">${escapeHtml(m.brandName)}</bdi>
            <div style="font-size:13px;color:var(--success);">الصحيح: <bdi class="ltr">${escapeHtml(m.answer)}</bdi></div>
            ${m.given ? `<div style="font-size:12px;color:var(--error);">إجابتك: <bdi class="ltr">${escapeHtml(m.given)}</bdi></div>` : ''}
          </div>
        `).join('')}
      </section>
    ` : ''}
  `;
  return {
    html,
    bind: () => {
      document.getElementById('btn-next-batch')?.addEventListener('click', async () => {
        const prev = trState.lastSummary;
        trState.lastSummary = null;
        const started = await startTrainingBatch({ mode: prev.mode, category: prev.category, batchSize: trState.batchSize, hardMode: prev.hardMode, classFilter: trState.classFilter });
        if (started.ok) { trState.activeSession = started.session; trState.questionStartedAt = Date.now(); }
        onRerender();
      });
      document.getElementById('btn-back-setup')?.addEventListener('click', () => {
        trState.lastSummary = null;
        onRerender();
      });
    }
  };
}
