// @ts-check
import { getAiConfig, saveAiConfig, clearAiApiKey, testAiConnection, protectApiKey, unlockApiKey, lockApiKey, removeApiKeyProtection } from '../../services/ai/aiService.js';
import { getAll } from '../../data/db.js';
import { STUDY_DISCLAIMER } from '../../domain/grounding.js';
import { showToast } from '../components/shell.js';
import { esc as escapeHtml } from '../utils/html.js';

const setState = { showKey: false, testing: false, testResult: '' };

export async function renderSettingsSection(onRerender) {
  const cfg = await getAiConfig();
  let storageInfo = 'غير متاح في هذا المتصفح';
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      const usedMb = ((est.usage || 0) / (1024 * 1024)).toFixed(2);
      const quotaMb = ((est.quota || 0) / (1024 * 1024)).toFixed(0);
      storageInfo = `${usedMb} MB مستخدم من أصل ${quotaMb} MB`;
    } catch {}
  }

  const html = `
    <section class="card">
      <h2 class="section-title">إعدادات مساعد الذكاء الاصطناعي (Google Gemini)</h2>
      <form id="ai-settings-form" class="form-stack">
        <label class="toggle-row">
          <input type="checkbox" name="enabled" ${cfg.enabled ? 'checked' : ''} />
          <span>تفعيل المساعد الذكي (أونلاين فقط)</span>
        </label>

        ${cfg.hasEncryptedKey ? `
          <div class="field">
            <span>مفتاح Google Gemini API</span>
            <div class="banner banner-info" style="font-size:13px;">
              ${cfg.locked ? 'المفتاح محمي بكلمة مرور وهو مقفل حالياً.' : 'المفتاح محمي بكلمة مرور ومفتوح في هذه الجلسة فقط.'}
            </div>
            ${cfg.locked ? `
              <div class="search-bar">
                <input class="input ltr" id="key-pass" type="password" autocomplete="off" placeholder="كلمة المرور" />
                <button class="btn btn-tonal btn-sm" id="btn-unlock-key" type="button">فتح</button>
              </div>
            ` : `
              <div class="btn-row">
                <button class="btn btn-tonal btn-sm" id="btn-lock-key" type="button">قفل الآن</button>
                <button class="btn btn-ghost btn-sm" id="btn-unprotect-key" type="button">إلغاء الحماية</button>
              </div>
            `}
          </div>
        ` : `
          <label class="field">
            <span>مفتاح Google Gemini API</span>
            <div class="search-bar">
              <input class="input ltr" name="apiKey" type="${setState.showKey ? 'text' : 'password'}" value="${escapeHtml(cfg.apiKey)}" placeholder="AIza..." autocomplete="off" />
              <button class="btn btn-ghost btn-sm" id="btn-toggle-key" type="button">${setState.showKey ? 'إخفاء' : 'إظهار'}</button>
            </div>
          </label>
          ${cfg.apiKey ? `
            <div class="field">
              <span style="font-size:13px;">حماية المفتاح بكلمة مرور (اختياري)</span>
              <div class="search-bar">
                <input class="input ltr" id="key-pass" type="password" autocomplete="new-password" placeholder="كلمة مرور (6 أحرف على الأقل)" />
                <button class="btn btn-tonal btn-sm" id="btn-protect-key" type="button">حماية</button>
              </div>
              <small class="text-subtle">يُشفَّر المفتاح بـ AES-256 ولا تُخزَّن كلمة المرور؛ ستحتاج لإدخالها مرة كل جلسة. إن نسيتها امسح المفتاح وأدخله من جديد.</small>
            </div>
          ` : ''}
        `}

        <div class="banner banner-warn" style="font-size:12px;">
          يتم حفظ مفتاح API محلياً على جهازك فقط. تُرسل الطلبات مباشرة من متصفحك إلى Google Gemini. لا تستخدم مفتاحاً لا يمكنك تحمّل انكشافه في تطبيق يعمل داخل المتصفح.
        </div>

        <label class="field">
          <span>معرّف الموديل (Gemini Model ID)</span>
          <input class="input ltr" name="model" value="${escapeHtml(cfg.model)}" placeholder="gemini-2.5-flash" />
        </label>

        <label class="toggle-row">
          <input type="checkbox" name="trainingCheckEnabled" ${cfg.trainingCheckEnabled ? 'checked' : ''} />
          <span>تفعيل زر «تحقق بالذكاء الاصطناعي» في التدريب الكتابي (اختياري)</span>
        </label>

        <div class="btn-row">
          <button class="btn btn-primary" style="flex:1;" type="submit">حفظ الإعدادات</button>
          <button class="btn btn-tonal" id="btn-test-ai" type="button" ${setState.testing ? 'disabled' : ''}>${setState.testing ? 'جارٍ الاختبار...' : 'اختبار الاتصال'}</button>
        </div>

        ${cfg.apiKey || cfg.hasEncryptedKey ? `<button class="btn btn-ghost btn-sm" id="btn-clear-key" type="button" style="color:var(--error);">مسح مفتاح API المحفوظ</button>` : ''}
        ${setState.testResult ? `<div class="banner banner-info" style="font-size:13px;">${escapeHtml(setState.testResult)}</div>` : ''}
      </form>
    </section>

    <section class="card">
      <h2 class="section-title">التخزين والتشخيص</h2>
      <div class="detail-row"><span>مساحة التخزين المحلية</span><b class="tabular ltr">${storageInfo}</b></div>
      <button class="btn btn-ghost btn-block" id="btn-export-log" type="button" style="margin-top:10px;">تصدير سجل التشخيص (Audit Log)</button>
    </section>

    <section class="card">
      <h2 class="section-title">عن التطبيق</h2>
      <p class="text-muted" style="margin:0 0 8px;font-size:14px;"><b>مدرّب الأدوية (PharmTrainer)</b> — الإصدار 6.0 (Tier B Offline-First PWA).</p>
      <p class="text-subtle" style="margin:0;font-size:13px;">${STUDY_DISCLAIMER}</p>
    </section>
  `;

  return {
    html,
    bind: () => {
      document.getElementById('btn-toggle-key')?.addEventListener('click', () => {
        setState.showKey = !setState.showKey;
        onRerender();
      });
      document.getElementById('ai-settings-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(/** @type {HTMLFormElement} */ (e.target));
        const keyField = fd.get('apiKey');
        await saveAiConfig({
          enabled: fd.get('enabled') === 'on',
          ...(keyField !== null ? { apiKey: String(keyField).trim() } : {}),
          model: String(fd.get('model') || 'gemini-2.5-flash').trim(),
          trainingCheckEnabled: fd.get('trainingCheckEnabled') === 'on'
        });
        showToast('تم حفظ إعدادات المساعد الذكي.');
        onRerender();
      });
      const passVal = () => /** @type {HTMLInputElement | null} */ (document.getElementById('key-pass'))?.value || '';
      document.getElementById('btn-protect-key')?.addEventListener('click', async () => {
        const res = await protectApiKey(passVal());
        showToast(res.ok ? 'تم تشفير المفتاح بكلمة المرور.' : res.error);
        onRerender();
      });
      document.getElementById('btn-unlock-key')?.addEventListener('click', async () => {
        const res = await unlockApiKey(passVal());
        showToast(res.ok ? 'تم فتح المفتاح لهذه الجلسة.' : res.error);
        onRerender();
      });
      document.getElementById('btn-lock-key')?.addEventListener('click', () => {
        lockApiKey();
        showToast('تم قفل المفتاح.');
        onRerender();
      });
      document.getElementById('btn-unprotect-key')?.addEventListener('click', async () => {
        const res = await removeApiKeyProtection();
        showToast(res.ok ? 'أُلغيت الحماية وحُفظ المفتاح كنص عادي.' : res.error);
        onRerender();
      });
      document.getElementById('btn-clear-key')?.addEventListener('click', async () => {
        await clearAiApiKey();
        showToast('تم مسح مفتاح API من الجهاز.');
        onRerender();
      });
      document.getElementById('btn-test-ai')?.addEventListener('click', async () => {
        const form = /** @type {HTMLFormElement} */ (document.getElementById('ai-settings-form'));
        const fd = new FormData(form);
        setState.testing = true;
        setState.testResult = '';
        onRerender();
        const typedKey = fd.get('apiKey');
        const res = await testAiConnection({
          apiKey: typedKey !== null ? String(typedKey).trim() : cfg.apiKey,
          model: String(fd.get('model') || '').trim()
        });
        setState.testing = false;
        setState.testResult = res.ok ? 'نجح الاتصال بـ Google Gemini بنجاح!' : res.error;
        onRerender();
      });
      document.getElementById('btn-export-log')?.addEventListener('click', async () => {
        const logs = await getAll('auditLog');
        const blob = new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'PharmTrainer_Diagnostics.json'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('تم تصدير سجل التشخيص.');
      });
    }
  };
}
