// @ts-check
import { filterLibraryItems } from '../../domain/search.js';
import { BROAD_CATEGORIES } from '../../domain/categories.js';
import { getEnrichedLibrary, saveVariant, softDeleteVariant, restoreVariant } from '../../services/databaseService.js';
import { getImageObjectUrl } from '../../services/trainingService.js';
import { ICONS } from '../components/icons.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/shell.js';
import { esc as escapeHtml } from '../utils/html.js';

const libState = {
  query: '',
  filter: 'all',
  category: 'drug',
  broadCategory: '',
  missingField: '',
  /** @type {string} */
  pendingOpenTarget: ''
};

/**
 * Deep-link helper: navigate to Library and immediately open a specific drug's detail sheet.
 * @param {string} idOrCode - variantId, brandId, or brandCode
 */
export function navigateToLibraryItem(idOrCode) {
  if (!idOrCode) {
    location.hash = '#library';
    return;
  }
  libState.pendingOpenTarget = idOrCode;
  const targetHash = `#library?item=${encodeURIComponent(idOrCode)}`;
  if (location.hash === targetHash) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = targetHash;
  }
}

function consumeDeepLinkTarget() {
  if (libState.pendingOpenTarget) {
    const t = libState.pendingOpenTarget;
    libState.pendingOpenTarget = '';
    return t;
  }
  const raw = (location.hash || '').replace(/^#/, '');
  const qIdx = raw.indexOf('?');
  if (qIdx === -1) return '';
  const params = new URLSearchParams(raw.slice(qIdx + 1));
  return params.get('item') || params.get('code') || '';
}

export function openVariantForm(variant, classes, indications, onSaved) {
  const isEdit = Boolean(variant && variant.id);
  const title = isEdit ? 'تعديل صنف دوائي' : 'إضافة دواء جديد';
  const html = `
    <form id="variant-form" class="form-stack">
      <label class="field">
        <span>الاسم التجاري (Brand Name) *</span>
        <input class="input ltr" dir="ltr" name="brandName" required value="${escapeHtml(variant?.brandName || '')}" placeholder="مثال: Actifast" />
      </label>
      <div class="field-row">
        <label class="field">
          <span>كود البراند (Medicine ID)</span>
          <input class="input ltr" dir="ltr" name="brandCode" value="${escapeHtml(variant?.brandCode || '')}" placeholder="MED_0001" />
        </label>
        <label class="field">
          <span>التركيز (Strength)</span>
          <input class="input ltr" dir="ltr" name="strength" value="${escapeHtml(variant?.strength || '')}" placeholder="50 mg" />
        </label>
      </div>
      <div class="field-row">
        <label class="field">
          <span>الشكل الصيدلي (Dosage Form)</span>
          <input class="input ltr" dir="ltr" name="dosageForm" value="${escapeHtml(variant?.dosageForm || '')}" placeholder="Tablets" />
        </label>
        <label class="field">
          <span>المادة الفعالة</span>
          <input class="input ltr" dir="ltr" name="activeIngredient" value="${escapeHtml(variant?.activeIngredient || '')}" placeholder="Diclofenac potassium" />
        </label>
      </div>
      <label class="field">
        <span>المجموعة الصيدلانية الرئيسية (Broad Category)</span>
        <select class="input ltr" dir="ltr" name="broadCategory">
          <option value="">تلقائي (يُستنتج من التصنيف الدوائي)</option>
          ${BROAD_CATEGORIES.map((bc) => `<option value="${escapeHtml(bc)}" ${variant?.broadCategory === bc ? 'selected' : ''}>${escapeHtml(bc)}</option>`).join('')}
        </select>
      </label>
      <label class="field">
        <span>التصنيف الدوائي الدقيق (Drug Class)</span>
        <input class="input ltr" dir="ltr" name="drugClassLabel" list="dl-classes" value="${escapeHtml(variant?.drugClassLabel || '')}" placeholder="Antibiotic (Lincosamides)" />
        <datalist id="dl-classes">${classes.map((c) => `<option value="${escapeHtml(c.label)}"></option>`).join('')}</datalist>
      </label>
      <label class="field">
        <span>الاستخدام الرئيسي (Primary Indication)</span>
        <input class="input ltr" dir="ltr" name="indicationLabel" list="dl-inds" value="${escapeHtml(variant?.indicationLabel || '')}" placeholder="Pain and inflammation" />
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
      <label class="toggle-row">
        <input type="checkbox" name="forceComplete" ${variant?.forceComplete ? 'checked' : ''} />
        <span>اعتماد الصنف كمكتمل وإدخاله للتدريب (تجاهل النواقص)</span>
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
        broadCategory: String(fd.get('broadCategory') || ''),
        drugClassLabel: String(fd.get('drugClassLabel') || ''),
        indicationLabel: String(fd.get('indicationLabel') || ''),
        category: String(fd.get('category') || 'drug'),
        refrigerated: fd.get('refrigerated') === 'on',
        forceComplete: fd.get('forceComplete') === 'on',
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

export function openDetailSheet(item, classes, indications, onChanged) {
  const row = (lbl, val) => `
    <div class="detail-row">
      <span class="text-muted">${lbl}</span>
      <span class="${val ? 'ltr' : 'text-subtle'}" ${val ? 'dir="ltr"' : ''}>${val ? escapeHtml(val) : 'غير مُدخل'}</span>
    </div>
  `;
  const html = `
    <div class="detail-stack">
      <div class="chips" style="margin-top:0;">
        ${item.refrigerated ? `<span class="chip chip-ice">${ICONS.snowflake} يحفظ في الثلاجة</span>` : ''}
        ${item.forceComplete ? `<span class="chip" style="background:var(--success-soft);color:var(--success);">معتمد كمكتمل</span>` : ''}
      </div>
      ${item.imageId ? `<div class="quiz-img-wrap" id="detail-img-slot" style="margin:4px 0;"><span class="text-muted" style="font-size:13px;">جارٍ تحميل صورة العبوة...</span></div>` : ''}
      ${row('كود البراند', item.brandCode)}
      ${row('التركيز', item.strength)}
      ${row('الشكل الصيدلي', item.dosageForm)}
      ${row('المادة الفعالة', item.activeIngredient)}
      ${row('المجموعة الرئيسية', item.broadCategory)}
      ${row('التصنيف الدوائي', item.drugClassLabel)}
      ${row('الاستخدام الرئيسي', item.indicationLabel)}
      <div class="btn-row" style="margin-top:12px;">
        <button class="btn btn-primary" style="flex:1;" id="btn-detail-edit" type="button">${ICONS.edit} تعديل</button>
        <button class="btn btn-ghost" id="btn-detail-del" type="button" style="color:var(--error);">${ICONS.trash} حذف</button>
      </div>
    </div>
  `;

  let detailObjUrl = null;
  openSheet(item.brandName, html, (panel, close) => {
    const cleanupAndClose = () => {
      if (detailObjUrl) { URL.revokeObjectURL(detailObjUrl); detailObjUrl = null; }
      close();
    };

    if (item.imageId) {
      getImageObjectUrl(item.imageId).then((url) => {
        const slot = panel.querySelector('#detail-img-slot');
        if (!slot || !url) return;
        detailObjUrl = url;
        slot.innerHTML = `<img src="${url}" alt="صورة علبة ${escapeHtml(item.brandName)}" class="quiz-img" />`;
      }).catch(() => {});
    }

    panel.querySelector('#btn-detail-edit')?.addEventListener('click', () => {
      cleanupAndClose();
      openVariantForm(item, classes, indications, onChanged);
    });
    panel.querySelector('#btn-detail-del')?.addEventListener('click', async () => {
      const res = await softDeleteVariant(item.id);
      if (res.ok) {
        cleanupAndClose();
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

function renderDrugListCards(list) {
  if (list.length === 0) {
    return `<section class="card text-muted" style="text-align:center;">لا توجد أصناف مطابقة للبحث الحالي.</section>`;
  }
  return list.map((item) => `
    <article class="drug-row" data-item-id="${escapeHtml(item.id)}" tabindex="0">
      <div class="thumb">${escapeHtml(item.brandName.charAt(0).toUpperCase())}</div>
      <div class="drug-info">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <bdi class="drug-name ltr" dir="ltr">${escapeHtml(item.brandName)}</bdi>
          ${item.brandCode ? `<span class="text-subtle ltr" dir="ltr" style="font-size:12px;">${escapeHtml(item.brandCode)}</span>` : ''}
        </div>
        <div class="drug-sub ltr" dir="ltr">${escapeHtml([item.strength, item.dosageForm].filter(Boolean).join(' · ') || (item.forceComplete ? 'مركّب / معتمد كمكتمل' : 'غير مُدخل'))}</div>
        ${item.activeIngredient ? `<div class="text-subtle ltr" dir="ltr" style="font-size:12px;margin-top:2px;">${escapeHtml(item.activeIngredient)}</div>` : ''}
        <div class="chips">
          ${item.drugClassLabel ? `<span class="chip chip-class ltr" dir="ltr">${escapeHtml(item.drugClassLabel)}</span>` : (!item.forceComplete ? `<span class="chip chip-missing">+ تصنيف</span>` : '')}
          ${item.refrigerated ? `<span class="chip chip-ice">${ICONS.snowflake} يحفظ في الثلاجة</span>` : ''}
          ${!item.indicationLabel && !item.forceComplete ? `<span class="chip chip-missing">+ استخدام</span>` : ''}
        </div>
      </div>
    </article>
  `).join('');
}

export async function renderLibraryView(onRerender) {
  const { items, classes, indications } = await getEnrichedLibrary();

  // Check if navigated via Deep Link (#library?item=<variantId|brandId|brandCode>)
  const deepTarget = consumeDeepLinkTarget();
  let autoOpenItem = null;
  if (deepTarget) {
    autoOpenItem = items.find((x) => x.id === deepTarget || x.brandId === deepTarget || x.brandCode === deepTarget) || null;
    if (autoOpenItem) {
      libState.category = autoOpenItem.category || 'drug';
      libState.filter = 'all';
      libState.broadCategory = '';
    }
    if (location.hash.includes('?')) {
      history.replaceState(null, '', '#library');
    }
  }

  const scopedItems = items.filter((i) => (i.category || 'drug') === libState.category);
  const list = filterLibraryItems(items, libState);

  const html = `
    <div class="seg-tabs">
      <button class="seg-btn ${libState.category === 'drug' ? 'active' : ''}" data-cat="drug" type="button">الأدوية (${items.filter((i) => (i.category || 'drug') === 'drug').length})</button>
      <button class="seg-btn ${libState.category === 'cosmetic' ? 'active' : ''}" data-cat="cosmetic" type="button">Cosmetics (${items.filter((i) => i.category === 'cosmetic').length})</button>
    </div>
    <div class="search-bar">
      <input class="input" id="lib-search" type="search" autocomplete="off" value="${escapeHtml(libState.query)}" placeholder="ابحث فوراً بالاسم التجاري، المادة الفعالة، أو التصنيف..." />
      <button class="btn btn-primary" id="btn-add-drug" type="button" aria-label="إضافة دواء">${ICONS.plus}</button>
    </div>

    ${libState.category === 'drug' ? `
      <select class="input" id="lib-broad-cat" aria-label="تصفية بالمجموعة الصيدلانية">
        <option value="">كل المجموعات الصيدلانية (${scopedItems.length})</option>
        ${BROAD_CATEGORIES.map((bc) => {
          const cnt = scopedItems.filter((i) => i.broadCategory === bc).length;
          return `<option value="${escapeHtml(bc)}" ${libState.broadCategory === bc ? 'selected' : ''}>${escapeHtml(bc)} (${cnt})</option>`;
        }).join('')}
      </select>
    ` : ''}

    <div class="filter-row">
      <button class="filter-chip ${libState.filter === 'all' ? 'active' : ''}" data-filter="all" type="button">الكل (${scopedItems.length})</button>
      <button class="filter-chip ${libState.filter === 'fridge' ? 'active' : ''}" data-filter="fridge" type="button">الثلاجة (${scopedItems.filter((i) => i.refrigerated).length})</button>
      <button class="filter-chip ${libState.filter === 'incomplete' ? 'active' : ''}" data-filter="incomplete" type="button">ناقص بيانات (${scopedItems.filter((i) => i.missing.length > 0).length})</button>
    </div>

    <div class="drug-list" id="lib-drug-list">
      ${renderDrugListCards(list)}
    </div>
  `;

  return {
    html,
    bind: () => {
      const bindRows = () => {
        document.querySelectorAll('#lib-drug-list [data-item-id]').forEach((row) => {
          const activate = () => {
            const id = row.getAttribute('data-item-id');
            const found = items.find((x) => x.id === id);
            if (found) openDetailSheet(found, classes, indications, onRerender);
          };
          row.addEventListener('click', activate);
          row.addEventListener('keydown', (ev) => {
            if (/** @type {KeyboardEvent} */ (ev).key === 'Enter' || /** @type {KeyboardEvent} */ (ev).key === ' ') {
              ev.preventDefault();
              activate();
            }
          });
        });
      };

      bindRows();

      // Live Search: update ONLY #lib-drug-list in place so #lib-search never loses focus or closes mobile keyboard!
      document.getElementById('lib-search')?.addEventListener('input', (e) => {
        libState.query = /** @type {HTMLInputElement} */ (e.target).value;
        const listEl = document.getElementById('lib-drug-list');
        if (listEl) {
          listEl.innerHTML = renderDrugListCards(filterLibraryItems(items, libState));
          bindRows();
        }
      });

      document.getElementById('lib-broad-cat')?.addEventListener('change', (e) => {
        libState.broadCategory = /** @type {HTMLSelectElement} */ (e.target).value;
        onRerender();
      });

      document.querySelectorAll('[data-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          libState.category = btn.getAttribute('data-cat') || 'drug';
          libState.broadCategory = '';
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

      if (autoOpenItem) {
        const targetCard = document.querySelector(`#lib-drug-list [data-item-id="${CSS.escape(autoOpenItem.id)}"]`);
        targetCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        openDetailSheet(autoOpenItem, classes, indications, onRerender);
      }
    }
  };
}
