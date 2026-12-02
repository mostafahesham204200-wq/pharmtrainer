// @ts-check
import { filterLibraryItems } from '../../domain/search.js';
import { getEnrichedLibrary, saveVariant, softDeleteVariant, restoreVariant } from '../../services/databaseService.js';
import { ICONS } from '../components/icons.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/shell.js';
import { esc as escapeHtml } from '../utils/html.js';

const libState = { query: '', filter: 'all', category: 'drug', missingField: '' };

export function openVariantForm(variant, classes, indications, onSaved) {
  const isEdit = Boolean(variant && variant.id);
  const title = isEdit ? 'تعديل صنف دوائي' : 'إضافة دواء جديد';
  const html = `
    <form id="variant-form" class="form-stack">
      <label class="field">
        <span>الاسم التجاري (Brand Name) *</span>
        <input class="input ltr" name="brandName" required value="${escapeHtml(variant?.brandName || '')}" placeholder="مثال: Actifast" />
      </label>
      <div class="field-row">
        <label class="field">
          <span>كود البراند (Medicine ID)</span>
          <input class="input ltr" name="brandCode" value="${escapeHtml(variant?.brandCode || '')}" placeholder="MED_0001" />
        </label>
        <label class="field">
          <span>التركيز (Strength)</span>
          <input class="input ltr" name="strength" value="${escapeHtml(variant?.strength || '')}" placeholder="50 mg" />
        </label>
      </div>
      <div class="field-row">
        <label class="field">
          <span>الشكل الصيدلي (Dosage Form)</span>
          <input class="input ltr" name="dosageForm" value="${escapeHtml(variant?.dosageForm || '')}" placeholder="Tablets" />
        </label>
        <label class="field">
          <span>المادة الفعالة</span>
          <input class="input ltr" name="activeIngredient" value="${escapeHtml(variant?.activeIngredient || '')}" placeholder="Diclofenac potassium" />
        </label>
      </div>
      <label class="field">
        <span>التصنيف الدوائي (Drug Class)</span>
        <input class="input ltr" name="drugClassLabel" list="dl-classes" value="${escapeHtml(variant?.drugClassLabel || '')}" placeholder="NSAIDs" />
        <datalist id="dl-classes">${classes.map((c) => `<option value="${escapeHtml(c.label)}"></option>`).join('')}</datalist>
      </label>
      <label class="field">
        <span>الاستخدام الرئيسي (Primary Indication)</span>
        <input class="input ltr" name="indicationLabel" list="dl-inds" value="${escapeHtml(variant?.indicationLabel || '')}" placeholder="Pain and inflammation" />
        <datalist id="dl-inds">${indications.map((i) => `<option value="${escapeHtml(i.label)}"></option>`).join('')}</datalist>
      </label>
      <label class="field">
        <span>القسم (Category)</span>
        <select class="input" name="category">
          <option value="drug" ${(variant?.category || 'drug') === 'drug' ? 'selected' : ''}>الأدوية (Drugs)</option>
          <option value="cosmetic" ${variant?.category === 'cosmetic' ? 'selected' : ''}>مستحضرات التجميل (Cosmetics)</option>
        </select>
      </label>
      <label class="toggle-row">
        <input type="checkbox" name="refrigerated" ${variant?.refrigerated ? 'checked' : ''} />
        <span>يحفظ في الثلاجة (Refrigerated)</span>
      </label>
      <label class="field">
        <span>صورة العبوة (اختياري)</span>
        <input class="input" type="file" name="image" accept="image/*" style="padding-top:12px;" />
        ${variant?.imageId ? '<small class="text-subtle">يوجد صورة محفوظة — اختر ملفاً جديداً لاستبدالها.</small>' : ''}
      </label>
      <div id="form-error" class="form-error"></div>
      <button class="btn btn-primary btn-block" type="submit">${isEdit ? 'حفظ التعديلات' : 'إضافة للمكتبة'}</button>
    </form>
  `;

  openSheet(title, html, (panel, close) => {
    const form = panel.querySelector('#variant-form');
    const errEl = panel.querySelector('#form-error');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(/** @type {HTMLFormElement} */ (form));
      const res = await saveVariant({
        id: variant?.id,
        brandName: String(fd.get('brandName') || ''),
        brandCode: String(fd.get('brandCode') || ''),
        strength: String(fd.get('strength') || ''),
        dosageForm: String(fd.get('dosageForm') || ''),
        activeIngredient: String(fd.get('activeIngredient') || ''),
        drugClassLabel: String(fd.get('drugClassLabel') || ''),
        indicationLabel: String(fd.get('indicationLabel') || ''),
        category: String(fd.get('category') || 'drug'),
        refrigerated: fd.get('refrigerated') === 'on',
        imageFile: fd.get('image')
      });
      if (!res.ok) {
        if (errEl) errEl.textContent = res.error;
        return;
      }
      close();
      showToast(isEdit ? 'تم حفظ التعديلات.' : 'تمت إضافة الدواء بنجاح.');
      onSaved();
    });
  });
}

function openDetailSheet(item, classes, indications, onChanged) {
  const row = (lbl, val) => `
    <div class="detail-row">
      <span class="text-muted">${lbl}</span>
      <span class="${val ? 'ltr' : 'text-subtle'}">${val ? escapeHtml(val) : 'غير مُدخل'}</span>
    </div>
  `;
  const html = `
    <div class="detail-stack">
      ${item.refrigerated ? `<span class="chip chip-ice">${ICONS.snowflake} يحفظ في الثلاجة</span>` : ''}
      ${row('كود البراند', item.brandCode)}
      ${row('التركيز', item.strength)}
      ${row('الشكل الصيدلي', item.dosageForm)}
      ${row('المادة الفعالة', item.activeIngredient)}
      ${row('التصنيف الدوائي', item.drugClassLabel)}
      ${row('الاستخدام الرئيسي', item.indicationLabel)}
      <div class="btn-row" style="margin-top:12px;">
        <button class="btn btn-primary" style="flex:1;" id="btn-detail-edit" type="button">${ICONS.edit} تعديل</button>
        <button class="btn btn-ghost" id="btn-detail-del" type="button" style="color:var(--error);">${ICONS.trash} حذف</button>
      </div>
    </div>
  `;

  openSheet(item.brandName, html, (panel, close) => {
    panel.querySelector('#btn-detail-edit')?.addEventListener('click', () => {
      close();
      openVariantForm(item, classes, indications, onChanged);
    });
    panel.querySelector('#btn-detail-del')?.addEventListener('click', async () => {
      const res = await softDeleteVariant(item.id);
      if (res.ok) {
        close();
        showToast('تم نقل الصنف إلى سلة المهملات.', {
          actionLabel: 'تراجع',
          onAction: async () => {
            await restoreVariant(item.id);
            onChanged();
          }
        });
        onChanged();
      }
    });
  });
}

export async function renderLibraryView(onRerender) {
  const { items, classes, indications } = await getEnrichedLibrary();
  const list = filterLibraryItems(items, libState);

  const html = `
    <div class="seg-tabs">
      <button class="seg-btn ${libState.category === 'drug' ? 'active' : ''}" data-cat="drug" type="button">الأدوية (${items.filter((i) => (i.category || 'drug') === 'drug').length})</button>
      <button class="seg-btn ${libState.category === 'cosmetic' ? 'active' : ''}" data-cat="cosmetic" type="button">Cosmetics (${items.filter((i) => i.category === 'cosmetic').length})</button>
    </div>
    <div class="search-bar">
      <input class="input" id="lib-search" type="search" value="${escapeHtml(libState.query)}" placeholder="ابحث بالاسم، المادة الفعالة، أو الكود..." />
      <button class="btn btn-primary" id="btn-add-drug" type="button" aria-label="إضافة دواء">${ICONS.plus}</button>
    </div>

    <div class="filter-row">
      <button class="filter-chip ${libState.filter === 'all' ? 'active' : ''}" data-filter="all" type="button">الكل (${items.length})</button>
      <button class="filter-chip ${libState.filter === 'fridge' ? 'active' : ''}" data-filter="fridge" type="button">الثلاجة (${items.filter((i) => i.refrigerated).length})</button>
      <button class="filter-chip ${libState.filter === 'incomplete' ? 'active' : ''}" data-filter="incomplete" type="button">ناقص بيانات (${items.filter((i) => i.missing.length > 0).length})</button>
    </div>

    <div class="drug-list">
      ${list.length === 0 ? `<section class="card text-muted" style="text-align:center;">لا توجد أصناف مطابقة للبحث الحالي.</section>` : list.map((item) => `
        <article class="drug-row" data-item-id="${escapeHtml(item.id)}" tabindex="0">
          <div class="thumb">${escapeHtml(item.brandName.charAt(0).toUpperCase())}</div>
          <div class="drug-info">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <bdi class="drug-name ltr">${escapeHtml(item.brandName)}</bdi>
              ${item.brandCode ? `<span class="text-subtle ltr" style="font-size:12px;">${escapeHtml(item.brandCode)}</span>` : ''}
            </div>
            <div class="drug-sub ltr">${escapeHtml([item.strength, item.dosageForm].filter(Boolean).join(' · ') || 'غير مُدخل')}</div>
            <div class="chips">
              ${item.drugClassLabel ? `<span class="chip chip-class">${escapeHtml(item.drugClassLabel)}</span>` : `<span class="chip chip-missing">+ تصنيف</span>`}
              ${item.refrigerated ? `<span class="chip chip-ice">${ICONS.snowflake} ثلاجة</span>` : ''}
              ${!item.indicationLabel ? `<span class="chip chip-missing">+ استخدام</span>` : ''}
            </div>
          </div>
        </article>
      `).join('')}
    </div>
  `;

  return {
    html,
    bind: () => {
      document.getElementById('lib-search')?.addEventListener('input', (e) => {
        libState.query = /** @type {HTMLInputElement} */ (e.target).value;
        onRerender();
      });
      document.querySelectorAll('[data-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          libState.category = btn.getAttribute('data-cat') || 'drug';
          onRerender();
        });
      });
      document.querySelectorAll('[data-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          libState.filter = btn.getAttribute('data-filter') || 'all';
          libState.missingField = '';
          onRerender();
        });
      });
      document.getElementById('btn-add-drug')?.addEventListener('click', () => {
        openVariantForm(null, classes, indications, onRerender);
      });
      document.querySelectorAll('[data-item-id]').forEach((row) => {
        row.addEventListener('click', () => {
          const id = row.getAttribute('data-item-id');
          const found = items.find((x) => x.id === id);
          if (found) openDetailSheet(found, classes, indications, onRerender);
        });
      });
    }
  };
}
