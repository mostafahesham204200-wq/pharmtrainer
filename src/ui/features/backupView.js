// @ts-check
import { exportBackupZip, previewBackupZip, restoreBackupZip } from '../../services/backupService.js';
import { getSetting } from '../../data/repositories.js';
import { showToast } from '../components/shell.js';

const bkState = {
  includeApiKey: false,
  /** @type {any} */
  parsed: null,
  restoreMode: 'replace'
};

export async function renderBackupSection(onRerender) {
  const lastBackupAt = await getSetting('lastBackupAt', null);
  const lastStr = lastBackupAt ? new Date(lastBackupAt).toLocaleString('ar-EG') : 'لم يتم أخذ نسخة بعد';
  const p = bkState.parsed;

  const html = `
    <section class="card">
      <h2 class="section-title">تصدير نسخة احتياطية (ZIP)</h2>
      <p class="text-muted" style="margin:0 0 10px;font-size:14px;">تحفظ النسخة الاحتياطية كل الأدوية، الصور، التقدم، والتصنيفات مع بصمة تحقق <bdi class="ltr">SHA-256</bdi>.</p>
      <div class="text-subtle" style="font-size:13px;margin-bottom:12px;">آخر نسخة احتياطية: <b>${lastStr}</b></div>

      <label class="toggle-row" style="margin-bottom:8px;">
        <input type="checkbox" id="bk-include-key" ${bkState.includeApiKey ? 'checked' : ''} />
        <span>تضمين مفتاح Gemini API في النسخة الاحتياطية</span>
      </label>
      ${bkState.includeApiKey ? `
        <div class="banner banner-warn" style="margin-bottom:12px;font-size:13px;">
          تحذير: سيحتوي ملف النسخة الاحتياطية على مفتاح API الخاص بك. أي شخص يحصل على هذا الملف قد يتمكن من استخدام مفتاحك.
        </div>
      ` : ''}

      <button class="btn btn-primary btn-block" id="btn-export-bk" type="button">إنشاء وتحميل النسخة الاحتياطية</button>
    </section>

    <section class="card">
      <h2 class="section-title">استعادة نسخة احتياطية</h2>
      <input type="file" id="bk-file-input" accept=".zip" class="input" style="padding-top:12px;" />

      ${p ? `
        <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">
          <div style="font-weight:700;margin-bottom:8px;">معاينة النسخة الاحتياطية (سليمة 100%)</div>
          <p class="text-muted tabular" style="font-size:13px;margin:0 0 10px;">
            براندات: ${p.manifest.counts.brands} · أصناف: ${p.manifest.counts.variants} · صور: ${p.manifest.counts.images} · محاولات: ${p.manifest.counts.attempts}
          </p>
          <div class="seg-tabs" style="margin-bottom:12px;">
            <button class="seg-btn ${bkState.restoreMode === 'replace' ? 'active' : ''}" data-rmode="replace" type="button">استبدال كامل</button>
            <button class="seg-btn ${bkState.restoreMode === 'merge' ? 'active' : ''}" data-rmode="merge" type="button">دمج مع الحالي</button>
          </div>
          <div class="btn-row">
            <button class="btn btn-primary" style="flex:1;" id="btn-apply-restore" type="button">تأكيد الاستعادة</button>
            <button class="btn btn-ghost" id="btn-cancel-restore" type="button">إلغاء</button>
          </div>
        </div>
      ` : ''}
    </section>
  `;

  return {
    html,
    bind: () => {
      document.getElementById('bk-include-key')?.addEventListener('change', (e) => {
        bkState.includeApiKey = /** @type {HTMLInputElement} */ (e.target).checked;
        onRerender();
      });
      document.getElementById('btn-export-bk')?.addEventListener('click', async () => {
        const res = await exportBackupZip({ includeApiKey: bkState.includeApiKey });
        if (!res.ok) return;
        const fname = `PharmTrainer_Backup_${new Date().toISOString().slice(0, 10)}.zip`;
        const file = new File([res.blob], fname, { type: 'application/zip' });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: fname }); showToast('تمت مشاركة النسخة الاحتياطية.'); onRerender(); return; } catch {}
        }
        const url = URL.createObjectURL(res.blob);
        const a = document.createElement('a');
        a.href = url; a.download = fname; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        showToast('تم تحميل النسخة الاحتياطية بنجاح.');
        onRerender();
      });
      document.getElementById('bk-file-input')?.addEventListener('change', async (e) => {
        const f = /** @type {HTMLInputElement} */ (e.target).files?.[0];
        if (!f) return;
        const res = await previewBackupZip(f);
        if (!res.ok) { showToast(res.error); return; }
        bkState.parsed = res;
        onRerender();
      });
      document.querySelectorAll('[data-rmode]').forEach((b) => {
        b.addEventListener('click', () => {
          bkState.restoreMode = b.getAttribute('data-rmode') || 'replace';
          onRerender();
        });
      });
      document.getElementById('btn-apply-restore')?.addEventListener('click', async () => {
        if (!bkState.parsed) return;
        const res = await restoreBackupZip(bkState.parsed, /** @type {any} */ (bkState.restoreMode));
        if (res.ok) {
          bkState.parsed = null;
          showToast(res.merge
            ? `تم الدمج: ${res.merge.added} جديد، ${res.merge.updated} محدّث، ${res.merge.skipped} متجاهل (${res.brandsCount} براند).`
            : `تمت الاستعادة بنجاح (${res.brandsCount} براند).`);
          onRerender();
        }
      });
      document.getElementById('btn-cancel-restore')?.addEventListener('click', () => {
        bkState.parsed = null;
        onRerender();
      });
    }
  };
}
