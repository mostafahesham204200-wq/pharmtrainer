// @ts-check
import { matchBrandAnswer, matchAnyBrandRecall } from '../../domain/matcher.js';
import { abandonSession, recordAttempt, getImageObjectUrl } from '../../services/trainingService.js';
import { getAiConfig, checkTypedAnswerWithAi } from '../../services/ai/aiService.js';
import { getEnrichedLibrary } from '../../services/databaseService.js';
import { navigateToLibraryItem } from './library.js';
import { ICONS } from '../components/icons.js';
import { esc as escapeHtml } from '../utils/html.js';
import { renderSafeMarkdown } from '../../domain/grounding.js';
import { trState, speakWord } from './trainingState.js';

/** One question at a time: render, grade, record, and either show feedback (Practice) or auto-advance (Exam). */
export async function renderSessionView(onRerender, allBrandNames) {
  const sess = trState.activeSession;
  const q = sess.questions[sess.index];
  if (!q) {
    trState.lastSummary = sess;
    trState.activeSession = null;
    onRerender();
    return { html: '', bind: () => {} };
  }
  if (!trState.questionStartedAt) trState.questionStartedAt = Date.now();

  const nextImgId = q.imageId || null;
  if (nextImgId !== trState.imgForId) {
    if (trState.imgUrl) URL.revokeObjectURL(trState.imgUrl);
    trState.imgUrl = nextImgId ? await getImageObjectUrl(nextImgId) : null;
    trState.imgForId = nextImgId;
    trState.imgExpanded = false;
  }

  const total = sess.questions.length;
  const letters = ['A', 'B', 'C', 'D'];
  const isExam = Boolean(sess.examMode);
  const fb = isExam ? null : trState.feedback;
  const aiCfg = await getAiConfig();
  const aiCheckAvailable = !isExam && aiCfg.enabled && aiCfg.trainingCheckEnabled && Boolean(aiCfg.apiKey) && navigator.onLine;

  // Show Refrigerated badge on drug cards whenever refrigeration is NOT the answer being tested
  const showFridgeBadge = Boolean(q.refrigerated && q.mode !== 'refrigerated' && !q.imageOnly && !q.subject);
  const fridgeBadgeHtml = showFridgeBadge
    ? `<div style="margin-top:6px;"><span class="chip chip-ice">${ICONS.snowflake} يحفظ في الثلاجة</span></div>`
    : '';

  let bodyHtml = '';
  if (q.kind === 'mcq') {
    let headerHtml = '';
    if (q.imageOnly) {
      headerHtml = `<div class="quiz-img-wrap">${trState.imgUrl ? `<img src="${trState.imgUrl}" alt="صورة علبة الدواء" class="quiz-img" />` : '<div class="text-muted">جارٍ تحميل الصورة...</div>'}</div>`;
    } else if (q.subject) {
      headerHtml = `<div class="quiz-subject ltr" dir="ltr" style="font-size:19px;">${escapeHtml(q.subject)}</div>`;
    } else if (q.imageId && trState.imgUrl) {
      headerHtml = `
        <div class="quiz-brand-media ${trState.imgExpanded ? 'expanded' : ''}">
          <button type="button" class="quiz-brand-thumb" id="btn-zoom-img" aria-label="تكبير أو تصغير صورة العلبة" title="اضغط لتكبير/تصغير الصورة">
            <img src="${trState.imgUrl}" alt="صورة علبة ${escapeHtml(q.brandName)}" />
          </button>
          <div class="quiz-brand-info">
            <div class="quiz-brand-name ltr" dir="ltr">${escapeHtml(q.brandName)}</div>
            ${q.subtitle ? `<div class="quiz-brand-sub text-muted ltr" dir="ltr">${escapeHtml(q.subtitle)}</div>` : ''}
            ${fridgeBadgeHtml}
          </div>
        </div>
      `;
    } else {
      headerHtml = `
        <div class="quiz-subject ltr" dir="ltr">${escapeHtml(q.brandName)}</div>
        ${q.subtitle ? `<div class="text-muted ltr" dir="ltr" style="text-align:center;font-size:14px;margin-bottom:8px;">${escapeHtml(q.subtitle)}</div>` : ''}
        ${showFridgeBadge ? `<div style="text-align:center;margin-bottom:12px;"><span class="chip chip-ice">${ICONS.snowflake} يحفظ في الثلاجة</span></div>` : ''}
      `;
    }

    bodyHtml = `
      ${headerHtml}
      <div class="quiz-options">
        ${q.options.map((opt, idx) => {
          let cls = 'quiz-opt';
          if (fb) {
            if (opt === q.answer) cls += ' correct';
            else if (opt === fb.answerGiven) cls += ' wrong';
          }
          return `<button class="${cls}" data-mcq-opt="${escapeHtml(opt)}" type="button" ${fb ? 'disabled' : ''}>
            <span class="badge-letter">${letters[idx] || idx + 1}</span>
            <span class="ltr" dir="ltr" style="text-align:start;flex:1;">${escapeHtml(opt)}</span>
          </button>`;
        }).join('')}
      </div>
    `;
  } else if (q.kind === 'audio_type') {
    bodyHtml = `
      <div style="text-align:center;margin:16px 0;">
        <button class="audio-btn" id="btn-speak" type="button" aria-label="استمع للنطق">${ICONS.training}</button>
        <div class="text-muted" style="font-size:13px;margin-top:8px;">اضغط للاستماع لنطق الدواء</div>
      </div>
      <form id="audio-form" class="form-stack">
        <input class="input ltr" dir="ltr" id="audio-input" autocomplete="off" placeholder="اكتب الاسم التجاري بالإنجليزية..." ${fb ? 'disabled' : ''} value="${fb ? escapeHtml(fb.answerGiven) : ''}" />
        ${!fb ? `<button class="btn btn-primary btn-block" type="submit">${isExam ? 'تأكيد والانتقال للتالي' : 'تحقق من الإجابة'}</button>` : ''}
      </form>
    `;
  } else if (q.kind === 'set_input') {
    bodyHtml = `
      <div class="quiz-subject ltr" dir="ltr" style="font-size:19px;margin-bottom:12px;">${escapeHtml(q.indicationLabel)}</div>
      <form id="recall-form" class="form-stack">
        <input class="input ltr" dir="ltr" id="recall-input" autocomplete="off" ${sess.hardMode ? '' : 'list="dl-brands"'} placeholder="اكتب اسماً تجارياً واحداً على الأقل..." ${fb ? 'disabled' : ''} value="${fb ? escapeHtml(fb.answerGiven) : ''}" />
        ${sess.hardMode ? '' : `<datalist id="dl-brands">${allBrandNames.map((b) => `<option value="${escapeHtml(b)}"></option>`).join('')}</datalist>`}
        ${!fb ? `<button class="btn btn-primary btn-block" id="btn-submit-recall" type="submit">${isExam ? 'تأكيد والانتقال للتالي' : 'تحقق من الإجابة'}</button>` : ''}
      </form>
    `;
  }

  const displayCorrectAnswer = fb?.matchedBrand || q.answer;

  const html = `
    <div class="quiz-topbar">
      <button class="icon-btn" id="btn-exit-quiz" type="button" aria-label="إنهاء الجولة">${ICONS.close}</button>
      <div class="seg-progress">
        ${sess.questions.map((_, i) => `<span class="seg-bar ${i < sess.index ? 'done' : i === sess.index ? 'current' : ''}"></span>`).join('')}
      </div>
      ${isExam ? `<span class="chip chip-sample" style="font-size:11px;">امتحان</span>` : ''}
      <span class="tabular text-muted" style="font-size:13px;font-weight:700;">${sess.index + 1}/${total}</span>
    </div>

    <section class="card">
      <p class="text-muted" style="margin:0 0 10px;font-size:14px;">${escapeHtml(q.prompt)}</p>
      ${bodyHtml}
    </section>

    ${fb ? `
      <section class="card" id="quiz-feedback-card" aria-live="polite" style="border-color:${fb.correct ? 'var(--success)' : 'var(--error)'};background:${fb.correct ? 'var(--success-soft)' : 'var(--error-soft)'};">
        <div style="font-weight:700;color:${fb.correct ? 'var(--success)' : 'var(--error)'};margin-bottom:4px;">
          ${fb.status === 'almost' ? 'قريبة جداً — إجابة مقبولة!' : fb.correct ? 'إجابة صحيحة' : 'إجابة غير صحيحة'}
        </div>
        ${q.imageOnly && q.brandName ? `<div style="font-size:13px;margin-bottom:2px;">الصنف: <bdi class="ltr" dir="ltr" style="font-weight:700;">${escapeHtml(q.brandName)}</bdi></div>` : ''}
        <div style="font-size:14px;">الإجابة الصحيحة: <bdi class="ltr" dir="ltr" style="font-weight:700;">${escapeHtml(displayCorrectAnswer)}</bdi></div>
        ${fb.otherBrands && fb.otherBrands.length > 0 ? `
          <div style="font-size:13px;margin-top:6px;color:var(--text-2);">
            أصناف أخرى لنفس الاستخدام في مكتبتك: <bdi class="ltr" dir="ltr" style="font-weight:600;">${escapeHtml(fb.otherBrands.join(' · '))}</bdi>
          </div>
        ` : ''}
        ${fb.detail ? `<div style="font-size:13px;margin-top:4px;">${fb.detail}</div>` : ''}
        ${aiCheckAvailable && (q.kind === 'audio_type' || q.kind === 'set_input') && !fb.correct ? `
          <div style="margin-top:8px;">
            <button class="btn btn-tonal btn-sm" id="btn-ai-check" type="button" ${trState.aiCheck?.loading ? 'disabled' : ''}>${trState.aiCheck?.loading ? 'جارٍ التحقق...' : 'تحقق بالذكاء الاصطناعي'}</button>
            ${trState.aiCheck?.text ? `<div style="font-size:13px;margin-top:6px;">${renderSafeMarkdown(trState.aiCheck.text)}</div>` : ''}
            ${trState.aiCheck?.error ? `<div style="font-size:12px;margin-top:6px;color:var(--error);">${escapeHtml(trState.aiCheck.error)}</div>` : ''}
          </div>` : ''}
        <div class="btn-row" style="margin-top:12px;">
          <button class="btn btn-primary" style="flex:1;" id="btn-next-q" type="button">${sess.index + 1 >= total ? 'عرض الملخص' : 'السؤال التالي'}</button>
          <button class="btn btn-ghost btn-sm" id="btn-open-lib" type="button">فتح في المكتبة</button>
        </div>
      </section>
    ` : ''}
  `;

  async function submitEvaluation(evalRes) {
    const { updatedSession } = await recordAttempt(sess, q, evalRes, Date.now() - trState.questionStartedAt);
    if (isExam) {
      // Exam Mode: auto-advance immediately without per-question feedback
      trState.feedback = null;
      trState.chips = [];
      trState.aiCheck = null;
      trState.imgExpanded = false;
      trState.questionStartedAt = Date.now();
      if (trState.imgUrl) { URL.revokeObjectURL(trState.imgUrl); trState.imgUrl = null; trState.imgForId = null; }
      if (updatedSession.status === 'completed') {
        trState.lastSummary = updatedSession;
        trState.activeSession = null;
      } else {
        trState.activeSession = updatedSession;
      }
      trState.locked = false;
      onRerender();
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }

    trState.activeSession = { ...updatedSession, index: sess.index, status: 'active' };
    trState.feedback = { ...evalRes, nextSession: updatedSession };
    trState.locked = false;
    onRerender();
    requestAnimationFrame(() => {
      document.getElementById('quiz-feedback-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  return {
    html,
    bind: () => {
      document.getElementById('btn-exit-quiz')?.addEventListener('click', async () => {
        await abandonSession(sess);
        if (trState.imgUrl) URL.revokeObjectURL(trState.imgUrl);
        trState.activeSession = null; trState.feedback = null; trState.chips = [];
        trState.imgUrl = null; trState.imgForId = null; trState.imgExpanded = false; trState.aiCheck = null;
        onRerender();
      });

      document.getElementById('btn-zoom-img')?.addEventListener('click', () => {
        trState.imgExpanded = !trState.imgExpanded;
        onRerender();
      });

      document.getElementById('btn-ai-check')?.addEventListener('click', async () => {
        if (trState.aiCheck?.loading || !trState.feedback) return;
        trState.aiCheck = { loading: true };
        onRerender();
        const { items } = await getEnrichedLibrary();
        const item = items.find((it) => it.id === q.variantId) || null;
        const res = await checkTypedAnswerWithAi(q, trState.feedback.answerGiven || '', item);
        trState.aiCheck = res.ok ? { loading: false, text: res.text } : { loading: false, error: res.error };
        onRerender();
      });

      document.getElementById('btn-speak')?.addEventListener('click', () => speakWord(q.brandName));

      document.querySelectorAll('[data-mcq-opt]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (trState.locked || trState.feedback) return;
          trState.locked = true;
          const val = btn.getAttribute('data-mcq-opt') || '';
          await submitEvaluation({ correct: val === q.answer, answerGiven: val });
        });
      });

      document.getElementById('audio-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (trState.locked || trState.feedback) return;
        trState.locked = true;
        const typed = /** @type {HTMLInputElement} */ (document.getElementById('audio-input'))?.value || '';
        const m = matchBrandAnswer(typed, q.answer, allBrandNames);
        await submitEvaluation({
          correct: m.status === 'exact' || m.status === 'almost',
          status: m.status,
          answerGiven: typed
        });
      });

      document.getElementById('recall-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (trState.locked || trState.feedback) return;
        trState.locked = true;
        const typed = /** @type {HTMLInputElement} */ (document.getElementById('recall-input'))?.value || '';
        const r = matchAnyBrandRecall(typed, q.expectedBrands || [q.answer], allBrandNames);
        await submitEvaluation({
          correct: r.correct,
          status: r.status,
          matchedBrand: r.matchedBrand,
          otherBrands: r.otherBrands,
          partialScore: r.correct ? 1 : 0,
          answerGiven: typed
        });
      });

      document.getElementById('btn-next-q')?.addEventListener('click', () => {
        const nextSess = trState.feedback?.nextSession;
        trState.feedback = null; trState.chips = []; trState.aiCheck = null;
        trState.imgExpanded = false; trState.questionStartedAt = Date.now();
        if (trState.imgUrl) { URL.revokeObjectURL(trState.imgUrl); trState.imgUrl = null; trState.imgForId = null; }
        if (nextSess && nextSess.status === 'completed') {
          trState.lastSummary = nextSess;
          trState.activeSession = null;
        } else if (nextSess) {
          trState.activeSession = nextSess;
        }
        onRerender();
        window.scrollTo({ top: 0, behavior: 'instant' });
      });

      document.getElementById('btn-open-lib')?.addEventListener('click', () => {
        navigateToLibraryItem(q.variantId || q.brandId || '');
      });
    }
  };
}
