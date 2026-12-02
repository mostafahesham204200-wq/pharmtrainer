// @ts-check
import { AR } from '../i18n/ar.js';

/**
 * Render Home dashboard or first-run onboarding.
 * @param {{ brandsCount: number, variantsCount: number, fridgeCount: number, dueToday: number, incompleteCount: number, hasSample: boolean }} summary
 * @returns {string}
 */
export function renderHome(summary) {
  if (summary.variantsCount === 0) {
    return `
      <section class="card">
        <h2 class="section-title">${AR.home.onboardingTitle}</h2>
        <p class="text-muted" style="margin:0 0 16px;">${AR.home.onboardingDesc}</p>
        <button class="btn btn-primary btn-block" id="btn-load-sample" type="button">${AR.home.loadSample}</button>
      </section>

      <section class="card">
        <h2 class="section-title">${AR.home.installGuideTitle}</h2>
        <p class="text-muted" style="margin:0 0 8px;font-size:14px;">${AR.home.installAndroid}</p>
        <p class="text-muted" style="margin:0;font-size:14px;">${AR.home.installIOS}</p>
      </section>
    `;
  }

  return `
    <section class="card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;">
        <div>
          <div class="text-muted" style="font-size:13px;">${AR.home.dueToday}</div>
          <div class="tabular" style="font-size:30px;line-height:38px;font-weight:700;">${summary.dueToday}</div>
        </div>
        ${summary.hasSample ? `<span class="chip chip-sample">بيانات عينة</span>` : ''}
      </div>
      <button class="btn btn-primary btn-block" data-nav="training" type="button">${AR.home.continueTraining}</button>
    </section>

    <section class="stat-grid tabular">
      <div class="stat-tile"><div class="stat-val">${summary.brandsCount}</div><div class="stat-lbl">${AR.home.brandsCount}</div></div>
      <div class="stat-tile"><div class="stat-val">${summary.variantsCount}</div><div class="stat-lbl">${AR.home.variantsCount}</div></div>
      <div class="stat-tile"><div class="stat-val" style="color:var(--ice);">${summary.fridgeCount}</div><div class="stat-lbl">${AR.home.fridgeCount}</div></div>
    </section>

    <section class="card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <h2 class="section-title" style="margin:0;">${AR.home.needsCompletion}</h2>
        <span class="chip chip-missing tabular">${summary.incompleteCount}</span>
      </div>
      <p class="text-muted" style="margin:6px 0 0;font-size:14px;">${AR.home.needsCompletionSub}</p>
    </section>

    ${summary.hasSample ? `
      <section class="card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <span class="text-muted" style="font-size:14px;">تستخدم حالياً بيانات عينة للتجربة.</span>
        <button class="btn btn-ghost btn-sm" id="btn-remove-sample" type="button">${AR.home.removeSample}</button>
      </section>
    ` : ''}

    <p class="text-subtle" style="font-size:12px;text-align:center;margin:8px 0 0;">${AR.disclaimer}</p>
  `;
}
