// @ts-check
import { getAiConfig, askGroundedAssistant } from '../../services/ai/aiService.js';
import { getEnrichedLibrary } from '../../services/databaseService.js';
import { STUDY_DISCLAIMER, renderSafeMarkdown } from '../../domain/grounding.js';
import { openSheet } from '../components/sheet.js';
import { ICONS } from '../components/icons.js';
import { esc as escapeHtml } from '../utils/html.js';
import { normalizeSearch } from '../../domain/normalize.js';

const aiState = {
  /** @type {Array<{ role: 'user' | 'model', text: string }>} */
  messages: [],
  /** @type {Array<any>} */
  attached: [],
  loading: false,
  error: ''
};

function openDrugPicker(allItems, onPicked) {
  const html = `
    <input class="input" id="picker-search" type="search" placeholder="ابحث بالاسم التجاري أو المادة الفعالة..." style="margin-bottom:10px;" />
    <div id="picker-list" class="drug-list" style="max-height:50dvh;overflow-y:auto;"></div>
  `;
  openSheet('اختر دواءً من مكتبتك', html, (panel, close) => {
    const listEl = panel.querySelector('#picker-list');
    const renderList = (q) => {
      const nq = normalizeSearch(q);
      const filtered = allItems.filter((it) =>
        !nq || normalizeSearch(it.brandName).includes(nq) || normalizeSearch(it.activeIngredient).includes(nq)
      ).slice(0, 30);
      if (!listEl) return;
      listEl.innerHTML = filtered.map((it) => `
        <div class="detail-row" style="cursor:pointer;" data-pick-id="${escapeHtml(it.id)}">
          <div>
            <bdi class="ltr" style="font-weight:700;">${escapeHtml(it.brandName)}</bdi>
            <div class="text-subtle ltr" style="font-size:12px;">${escapeHtml([it.strength, it.dosageForm].filter(Boolean).join(' · '))}</div>
          </div>
          <span class="btn btn-tonal btn-sm">إرفاق</span>
        </div>
      `).join('') || '<p class="text-muted">لا توجد نتائج.</p>';

      listEl.querySelectorAll('[data-pick-id]').forEach((row) => {
        row.addEventListener('click', () => {
          const found = allItems.find((x) => x.id === row.getAttribute('data-pick-id'));
          if (found && !aiState.attached.some((a) => a.id === found.id)) {
            aiState.attached.push(found);
          }
          close();
          onPicked();
        });
      });
    };
    renderList('');
    panel.querySelector('#picker-search')?.addEventListener('input', (e) => renderList(e.target.value));
  });
}

export async function renderAssistantView(onRerender, onGoSettings) {
  const cfg = await getAiConfig();
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (!cfg.enabled) {
    return {
      html: `
        <section class="card" style="text-align:center;padding:24px 16px;">
          <h2 class="section-title">مساعد الذكاء الاصطناعي معطّل</h2>
          <p class="text-muted" style="margin:0 0 14px;font-size:14px;">المساعد اختياري ويعمل أونلاين فقط عبر Google Gemini. يمكنك تفعيله وإدخال مفتاح API من الإعدادات.</p>
          <button class="btn btn-primary" id="btn-go-ai-settings" type="button">فتح إعدادات المساعد الذكي</button>
        </section>
      `,
      bind: () => document.getElementById('btn-go-ai-settings')?.addEventListener('click', onGoSettings)
    };
  }

  if (!cfg.apiKey) {
    return {
      html: `
        <section class="card" style="text-align:center;padding:24px 16px;">
          <h2 class="section-title">${cfg.locked ? 'مفتاح Gemini API مقفل' : 'مطلوب إعداد مفتاح Gemini API'}</h2>
          <p class="text-muted" style="margin:0 0 14px;font-size:14px;">${cfg.locked ? 'افتح قفل المفتاح بكلمة المرور من الإعدادات لبدء استخدام المساعد.' : 'أدخل مفتاح Google Gemini API الخاص بك في الإعدادات لبدء استخدام المساعد.'}</p>
          <button class="btn btn-primary" id="btn-go-ai-settings" type="button">${cfg.locked ? 'فتح المفتاح' : 'إعداد مفتاح API'}</button>
        </section>
      `,
      bind: () => document.getElementById('btn-go-ai-settings')?.addEventListener('click', onGoSettings)
    };
  }

  const { items } = await getEnrichedLibrary();

  const sendPrompt = async (text) => {
    const clean = text.trim();
    if (!clean || aiState.loading || offline) return;
    aiState.messages.push({ role: 'user', text: clean });
    aiState.loading = true;
    aiState.error = '';
    onRerender();

    const res = await askGroundedAssistant(aiState.messages, aiState.attached);
    aiState.loading = false;
    if (!res.ok) aiState.error = res.error;
    else aiState.messages.push({ role: 'model', text: res.text });
    onRerender();
  };

  const html = `
    <div class="banner banner-info" style="font-size:12px;">${STUDY_DISCLAIMER}</div>
    ${offline ? `<div class="banner banner-warn">مساعد الذكاء الاصطناعي يتطلب اتصالاً بالإنترنت. بقية التطبيق تعمل أوفلاين بشكل طبيعي.</div>` : ''}

    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h2 class="section-title" style="margin:0;">أدوية مرفقة للسؤال (${aiState.attached.length})</h2>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-tonal btn-sm" id="btn-pick-drug" type="button">+ إرفاق دواء</button>
          ${aiState.messages.length > 0 ? `<button class="btn btn-ghost btn-sm" id="btn-clear-chat" type="button">محادثة جديدة</button>` : ''}
        </div>
      </div>

      ${aiState.attached.length > 0 ? `
        <div class="chips" style="margin-bottom:10px;">
          ${aiState.attached.map((a, idx) => `<span class="chip chip-class ltr">${escapeHtml(a.brandName)} <button type="button" data-rm-att="${idx}" style="border:0;background:none;cursor:pointer;color:inherit;">×</button></span>`).join('')}
        </div>
      ` : '<p class="text-subtle" style="margin:0 0 10px;font-size:13px;">أرفق دواءً أو اثنين من مكتبتك لضمان إجابة مرتبطة بقاعدة بياناتك.</p>'}

      <div class="filter-row">
        <button class="filter-chip" data-qa="explain" type="button">اشرح الدواء</button>
        <button class="filter-chip" data-qa="class" type="button">المادة الفعالة والتصنيف</button>
        <button class="filter-chip" data-qa="compare" type="button">قارن بين دوائين</button>
        <button class="filter-chip" data-qa="lookalike" type="button">فرّق بين الأسماء المتشابهة</button>
      </div>
    </section>

    <section class="chat-box">
      ${aiState.messages.length === 0 ? `<div class="card text-muted" style="text-align:center;font-size:14px;">ابدأ بسؤال أو اختر أحد الإجراءات السريعة بالأعلى.</div>` : aiState.messages.map((m) => `
        <div class="chat-bubble ${m.role === 'user' ? 'chat-user' : 'chat-ai'}">
          ${m.role === 'user' ? escapeHtml(m.text) : renderSafeMarkdown(m.text)}
        </div>
      `).join('')}
      ${aiState.loading ? `<div class="chat-bubble chat-ai text-muted">جارٍ التفكير والرد من Gemini...</div>` : ''}
      ${aiState.error ? `<div class="banner banner-warn">${escapeHtml(aiState.error)}</div>` : ''}
    </section>

    <form id="ai-chat-form" class="search-bar">
      <input class="input" id="ai-chat-input" placeholder="اكتب سؤالك هنا..." ${offline || aiState.loading ? 'disabled' : ''} />
      <button class="btn btn-primary" type="submit" ${offline || aiState.loading ? 'disabled' : ''}>إرسال</button>
    </form>
  `;

  return {
    html,
    bind: () => {
      document.getElementById('btn-pick-drug')?.addEventListener('click', () => openDrugPicker(items, onRerender));
      document.getElementById('btn-clear-chat')?.addEventListener('click', () => {
        aiState.messages = []; aiState.error = ''; onRerender();
      });
      document.querySelectorAll('[data-rm-att]').forEach((b) => {
        b.addEventListener('click', () => {
          aiState.attached.splice(Number(b.getAttribute('data-rm-att')), 1);
          onRerender();
        });
      });
      document.querySelectorAll('[data-qa]').forEach((b) => {
        b.addEventListener('click', () => {
          const action = b.getAttribute('data-qa');
          const names = aiState.attached.map((a) => a.brandName).join(' و ');
          if (action === 'explain') sendPrompt(names ? `اشرح الدواء: ${names}` : 'اختر دواءً لشرحه');
          if (action === 'class') sendPrompt(names ? `اشرح المادة الفعالة والتصنيف الدوائي لـ: ${names}` : 'اشرح المادة الفعالة والتصنيف الدوائي');
          if (action === 'compare') sendPrompt(names ? `قارن بين: ${names}` : 'قارن بين الدوائين المرفقين');
          if (action === 'lookalike') sendPrompt(names ? `فرّق بين الأسماء المتشابهة التالية بدقة بدون افتراض تشابه المادة الفعالة: ${names}` : 'كيف أفرق بين الأسماء التجارية المتشابهة؟');
        });
      });
      document.getElementById('ai-chat-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = /** @type {HTMLInputElement} */ (document.getElementById('ai-chat-input'));
        const val = inp?.value || '';
        if (inp) inp.value = '';
        sendPrompt(val);
      });
    }
  };
}
