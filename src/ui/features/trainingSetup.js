// @ts-check
import { MODES, checkEligibility } from '../../domain/quiz.js';
import { BROAD_CATEGORIES } from '../../domain/categories.js';
import { startTrainingBatch } from '../../services/trainingService.js';
import { showToast } from '../components/shell.js';
import { esc as escapeHtml } from '../utils/html.js';
import { trState } from './trainingState.js';

/** Mode / exam-vs-practice / size / 12-group broadCategory selection before a round starts. */
export function renderSetupView(items, classes, onRerender) {
  // Reset stale sub-class filter if switching to drug broad categories
  if (trState.category === 'drug' && trState.classFilter && !BROAD_CATEGORIES.includes(trState.classFilter)) {
    trState.classFilter = '';
  }

  const catItems = items.filter((i) => (i.category || 'drug') === trState.category);
  const elig = checkEligibility(items, trState.mode, { category: trState.category, classFilter: trState.classFilter });

  const filterOptionsHtml = trState.category === 'drug'
    ? BROAD_CATEGORIES.map((bc) => {
        const cnt = catItems.filter((i) => i.broadCategory === bc).length;
        return `<option value="${escapeHtml(bc)}" ${trState.classFilter === bc ? 'selected' : ''}>${escapeHtml(bc)} (${cnt})</option>`;
      }).join('')
    : classes.map((c) => `<option value="${escapeHtml(c.label)}" ${trState.classFilter === c.label ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('');

  const emptyMessage = trState.mode === 'lasa'
    ? 'لا تتوفر أزواج أسماء متشابهة (LASA) كافية ضمن الفلتر المختار حالياً. جرّب اختيار «كل التصنيفات» أو إضافة أصناف أخرى.'
    : 'لا توجد أصناف مؤهلة كافية لهذا الوضع حالياً. أضف بيانات أو استكمل النواقص أولاً.';

  const roundCount = Math.min(trState.batchSize, elig.eligible.length);

  const html = `
    <section class="card">
      <h2 class="section-title">إعداد جلسة التدريب</h2>
      <div class="seg-tabs" style="margin-bottom:10px;">
        <button class="seg-btn ${trState.category === 'drug' ? 'active' : ''}" data-tr-cat="drug" type="button">الأدوية (Drugs)</button>
        <button class="seg-btn ${trState.category === 'cosmetic' ? 'active' : ''}" data-tr-cat="cosmetic" type="button">Cosmetics</button>
      </div>

      <div class="seg-tabs" style="margin-bottom:14px;">
        <button class="seg-btn ${!trState.examMode ? 'active' : ''}" data-tr-exam="0" type="button">تدريب فوري (تصحيح فوري)</button>
        <button class="seg-btn ${trState.examMode ? 'active' : ''}" data-tr-exam="1" type="button">وضع الامتحان (Exam)</button>
      </div>

      <label class="field" style="margin-bottom:12px;">
        <span>وضع التدريب</span>
        <select class="input" id="tr-mode">
          ${MODES.map((m) => `<option value="${m.id}" ${trState.mode === m.id ? 'selected' : ''}>${m.label}</option>`).join('')}
        </select>
      </label>

      <div class="field-row" style="margin-bottom:12px;">
        <label class="field">
          <span>عدد الأسئلة</span>
          <select class="input" id="tr-size">
            <option value="10" ${trState.batchSize === 10 ? 'selected' : ''}>10 أسئلة</option>
            <option value="20" ${trState.batchSize === 20 ? 'selected' : ''}>20 سؤالاً</option>
            <option value="30" ${trState.batchSize === 30 ? 'selected' : ''}>30 سؤالاً</option>
          </select>
        </label>
        <label class="field">
          <span>تصفية بالتصنيف</span>
          <select class="input ltr" dir="ltr" id="tr-class">
            <option value="">كل التصنيفات (${catItems.length})</option>
            ${filterOptionsHtml}
          </select>
        </label>
      </div>

      ${trState.mode === 'indication_to_brand' ? `
        <label class="toggle-row" style="margin-bottom:10px;">
          <input type="checkbox" id="tr-hard" ${trState.hardMode ? 'checked' : ''} />
          <span>الوضع الصعب (إيقاف الإكمال التلقائي)</span>
        </label>
      ` : ''}

      ${elig.excludedCount > 0 && elig.eligible.length > 0 ? `
        <div class="banner banner-info" style="margin-bottom:12px;font-size:13px;">
          <span>تم استبعاد ${elig.excludedCount} صنف لعدم انطباق شروط هذا الوضع عليها.</span>
          <button class="btn btn-ghost btn-sm" data-nav="more" type="button">استكمال</button>
        </div>
      ` : ''}

      ${elig.eligible.length === 0 ? `
        <div class="banner banner-warn">${emptyMessage}</div>
      ` : `
        <button class="btn btn-primary btn-block" id="btn-start-quiz" type="button">
          ${trState.examMode ? `ابدأ الامتحان (${roundCount} أسئلة)` : `ابدأ التدريب (${roundCount} أسئلة)`}
        </button>
      `}
    </section>
  `;

  return {
    html,
    bind: () => {
      document.querySelectorAll('[data-tr-cat]').forEach((b) => {
        b.addEventListener('click', () => {
          trState.category = b.getAttribute('data-tr-cat') || 'drug';
          trState.classFilter = '';
          onRerender();
        });
      });
      document.querySelectorAll('[data-tr-exam]').forEach((b) => {
        b.addEventListener('click', () => {
          trState.examMode = b.getAttribute('data-tr-exam') === '1';
          onRerender();
        });
      });
      document.getElementById('tr-mode')?.addEventListener('change', (e) => {
        trState.mode = /** @type {HTMLSelectElement} */ (e.target).value; onRerender();
      });
      document.getElementById('tr-size')?.addEventListener('change', (e) => {
        trState.batchSize = Number(/** @type {HTMLSelectElement} */ (e.target).value); onRerender();
      });
      document.getElementById('tr-class')?.addEventListener('change', (e) => {
        trState.classFilter = /** @type {HTMLSelectElement} */ (e.target).value; onRerender();
      });
      document.getElementById('tr-hard')?.addEventListener('change', (e) => {
        trState.hardMode = /** @type {HTMLInputElement} */ (e.target).checked;
      });
      document.getElementById('btn-start-quiz')?.addEventListener('click', async () => {
        const res = await startTrainingBatch({
          mode: trState.mode,
          category: trState.category,
          batchSize: trState.batchSize,
          classFilter: trState.classFilter,
          hardMode: trState.hardMode,
          examMode: trState.examMode
        });
        if (!res.ok) {
          showToast(trState.mode === 'lasa'
            ? 'لا تتوفر أزواج أسماء متشابهة كافية ضمن الفلتر المختار.'
            : 'لا توجد أصناف كافية لتوليد أسئلة غير متداخلة.');
          return;
        }
        trState.activeSession = res.session;
        trState.questionStartedAt = Date.now();
        trState.feedback = null;
        trState.chips = [];
        onRerender();
      });
    }
  };
}
