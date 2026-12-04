// @ts-check
import { getEnrichedLibrary, getTrashItems, restoreVariant, permanentDeleteVariant, renameTaxonomy, setVariantForceComplete } from '../../services/databaseService.js';
import { openVariantForm } from './library.js';
import { renderImportSection, renderHealthSection } from './importView.js';
import { renderBackupSection } from './backupView.js';
import { renderAssistantView } from './assistant.js';
import { renderSettingsSection } from './settingsView.js';
import { showToast } from '../components/shell.js';
import { ICONS } from '../components/icons.js';
import { esc } from '../utils/html.js';

const manageState = { tab: 'import' };

const FIELD_LABELS = {
  image: 'بدون صورة', ingredient: 'بدون مادة فعالة', class: 'بدون تصنيف دوائي',
  indication: 'بدون استخدام رئيسي', strength: 'بدون تركيز', form: 'بدون شكل صيدلي'
};

export async function renderManageView(onRerender) {
  const [{ items, classes, indications }, trash] = await Promise.all([
    getEnrichedLibrary(), getTrashItems()
  ]);

  const incomplete = items.filter((i) => i.missing.length > 0);
  const counts = Object.fromEntries(Object.keys(FIELD_LABELS).map((k) => [k, items.filter((i) => i.missing.includes(k)).length]));

  let bodyHtml = '';
  let subBind = null;

  if (manageState.tab === 'import') {
    const sec = await renderImportSection(onRerender);
    bodyHtml = sec.html; subBind = sec.bind;
  } else if (manageState.tab === 'ai') {
    const sec = await renderAssistantView(onRerender, () => { manageState.tab = 'settings'; onRerender(); });
    bodyHtml = sec.html; subBind = sec.bind;
  } else if (manageState.tab === 'settings') {
    const sec = await renderSettingsSection(onRerender);
    bodyHtml = sec.html; subBind = sec.bind;
  } else if (manageState.tab === 'backup') {
    const sec = await renderBackupSection(onRerender);
    bodyHtml = sec.html; subBind = sec.bind;
  } else if (manageState.tab === 'health') {
    const sec = await renderHealthSection(onRerender);
    bodyHtml = sec.html; subBind = sec.bind;
  } else if (manageState.tab === 'queue') {
    bodyHtml = `
      <section class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h2 class="section-title" style="margin:0;">طابور استكمال البيانات (${incomplete.length})</h2>
          ${incomplete.length > 0 ? `<button class="btn btn-primary btn-sm" id="btn-next-incomplete" type="button">استكمال التالي</button>` : ''}
        </div>
        <div class="chips" style="margin-bottom:12px;">
          ${Object.entries(FIELD_LABELS).map(([k, lbl]) => `<span class="chip chip-class tabular">${lbl}: ${counts[k]}</span>`).join('')}
        </div>
        ${incomplete.length === 0 ? `<p class="text-muted" style="margin:0;">جميع الأصناف مكتملة البيانات.</p>` : incomplete.slice(0, 30).map((it) => `
          <div class="detail-row" style="flex-direction:column;align-items:stretch;gap:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
              <div style="min-width:0;"><bdi class="ltr" dir="ltr" style="font-weight:700;">${esc(it.brandName)}</bdi> <span class="text-subtle" style="font-size:12px;">(${it.missing.map((m) => FIELD_LABELS[m]).join('، ')})</span></div>
              <button class="btn btn-tonal btn-sm" data-edit-q="${esc(it.id)}" type="button">استكمال</button>
            </div>
            <label class="toggle-row" style="min-height:36px;font-size:13px;font-weight:500;color:var(--text-2);">
              <input type="checkbox" data-force-complete="${esc(it.id)}" ${it.forceComplete ? 'checked' : ''} />
              <span>اعتماد الصنف كمكتمل وإدخاله للتدريب (تجاهل النواقص)</span>
            </label>
          </div>
        `).join('')}
      </section>
    `;
  } else if (manageState.tab === 'trash') {
    bodyHtml = `
      <section class="card">
        <h2 class="section-title">سلة المهملات (${trash.length})</h2>
        ${trash.length === 0 ? `<p class="text-muted" style="margin:0;">سلة المهملات فارغة.</p>` : trash.map((t) => `
          <div class="detail-row">
            <div><bdi class="ltr" dir="ltr" style="font-weight:700;">${esc(t.brandName)}</bdi> <span class="text-muted ltr" dir="ltr" style="font-size:13px;">${esc(t.strength || '')} ${esc(t.dosageForm || '')}</span></div>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-tonal btn-sm" data-restore="${esc(t.id)}" type="button">${ICONS.restore} استعادة</button>
              <button class="btn btn-ghost btn-sm" data-perm-del="${esc(t.id)}" type="button" style="color:var(--error);">${ICONS.trash}</button>
            </div>
          </div>
        `).join('')}
      </section>
    `;
  } else {
    bodyHtml = `
      <section class="card">
        <h2 class="section-title">التصنيفات الدوائية (${classes.length})</h2>
        ${classes.map((c) => `<div class="detail-row"><span class="ltr" dir="ltr">${esc(c.label)}</span><button class="btn btn-ghost btn-sm" data-rename-store="drugClasses" data-rename-id="${esc(c.id)}" data-rename-label="${esc(c.label)}" type="button">إعادة تسمية</button></div>`).join('') || '<p class="text-muted">لا توجد تصنيفات بعد.</p>'}
      </section>
      <section class="card">
        <h2 class="section-title">الاستخدامات الرئيسية (${indications.length})</h2>
        ${indications.map((i) => `<div class="detail-row"><span class="ltr" dir="ltr">${esc(i.label)}</span><button class="btn btn-ghost btn-sm" data-rename-store="indications" data-rename-id="${esc(i.id)}" data-rename-label="${esc(i.label)}" type="button">إعادة تسمية</button></div>`).join('') || '<p class="text-muted">لا توجد استخدامات بعد.</p>'}
      </section>
    `;
  }

  const html = `
    <div class="filter-row">
      <button class="filter-chip ${manageState.tab === 'ai' ? 'active' : ''}" data-mtab="ai" type="button">المساعد الذكي</button>
      <button class="filter-chip ${manageState.tab === 'import' ? 'active' : ''}" data-mtab="import" type="button">استيراد</button>
      <button class="filter-chip ${manageState.tab === 'queue' ? 'active' : ''}" data-mtab="queue" type="button">استكمال (${incomplete.length})</button>
      <button class="filter-chip ${manageState.tab === 'taxonomy' ? 'active' : ''}" data-mtab="taxonomy" type="button">التصنيفات</button>
      <button class="filter-chip ${manageState.tab === 'backup' ? 'active' : ''}" data-mtab="backup" type="button">نسخ احتياطي</button>
      <button class="filter-chip ${manageState.tab === 'health' ? 'active' : ''}" data-mtab="health" type="button">فحص القاعدة</button>
      <button class="filter-chip ${manageState.tab === 'settings' ? 'active' : ''}" data-mtab="settings" type="button">الإعدادات</button>
      <button class="filter-chip ${manageState.tab === 'trash' ? 'active' : ''}" data-mtab="trash" type="button">المهملات (${trash.length})</button>
    </div>
    ${bodyHtml}
  `;

  return {
    html,
    bind: () => {
      document.querySelectorAll('[data-mtab]').forEach((b) => {
        b.addEventListener('click', () => { manageState.tab = b.getAttribute('data-mtab') || 'import'; onRerender(); });
      });
      if (subBind) subBind();
      document.getElementById('btn-next-incomplete')?.addEventListener('click', () => {
        if (incomplete[0]) openVariantForm(incomplete[0], classes, indications, onRerender);
      });
      document.querySelectorAll('[data-edit-q]').forEach((b) => {
        b.addEventListener('click', () => {
          const it = incomplete.find((x) => x.id === b.getAttribute('data-edit-q'));
          if (it) openVariantForm(it, classes, indications, onRerender);
        });
      });
      document.querySelectorAll('[data-force-complete]').forEach((chk) => {
        chk.addEventListener('change', async (e) => {
          const id = chk.getAttribute('data-force-complete') || '';
          const val = /** @type {HTMLInputElement} */ (e.target).checked;
          const res = await setVariantForceComplete(id, val);
          if (res.ok) {
            showToast('تم اعتماد الصنف كمكتمل وإدخاله للتدريب.', {
              actionLabel: 'تراجع',
              onAction: async () => {
                await setVariantForceComplete(id, false);
                onRerender();
              }
            });
            onRerender();
          }
        });
      });
      document.querySelectorAll('[data-restore]').forEach((b) => {
        b.addEventListener('click', async () => {
          const res = await restoreVariant(b.getAttribute('data-restore') || '');
          showToast(res.ok ? 'تمت استعادة الصنف بنجاح.' : res.error);
          onRerender();
        });
      });
      document.querySelectorAll('[data-perm-del]').forEach((b) => {
        b.addEventListener('click', async () => {
          await permanentDeleteVariant(b.getAttribute('data-perm-del') || '');
          showToast('تم الحذف النهائي.');
          onRerender();
        });
      });
      document.querySelectorAll('[data-rename-store]').forEach((b) => {
        b.addEventListener('click', async () => {
          const store = b.getAttribute('data-rename-store') || '';
          const id = b.getAttribute('data-rename-id') || '';
          const oldLabel = b.getAttribute('data-rename-label') || '';
          const next = prompt('أدخل الاسم الجديد:', oldLabel);
          if (!next || next.trim() === oldLabel) return;
          const res = await renameTaxonomy(store, id, next);
          showToast(res.ok ? 'تم تحديث الاسم بنجاح.' : res.error);
          onRerender();
        });
      });
    }
  };
}
