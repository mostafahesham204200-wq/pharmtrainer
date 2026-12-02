// @ts-check
import { prepareImportFile, commitImportPlan, runHealthCheck, cleanOrphanImages } from '../../services/importService.js';
import { showToast } from '../components/shell.js';
import { esc } from '../utils/html.js';

const impState = {
  category: 'drug',
  plan: null,
  imageFiles: new Map(),
  acceptedConflicts: new Set()
};

function downloadTemplateCsv() {
  const csv = 'Medicine ID,Brand Name,Strength,Dosage Form,Active Ingredient,Drug Class,Primary Indication,Refrigeration Required,Image Filename\nMED_0001,Actifast,50 mg,Tablets,Diclofenac potassium,NSAIDs,Pain and inflammation,No,MED_0001.jpeg\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'PharmTrainer_Template.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function renderImportSection(onRerender) {
  const p = impState.plan;
  const html = `
    <section class="card">
      <h2 class="section-title">استيراد دفعة جديدة (Excel / CSV / ZIP)</h2>
      <p class="text-muted" style="margin:0 0 12px;font-size:14px;">اختر قسم الدفعة أولاً ثم ارفع ملف <bdi class="ltr">Medicines.xlsx</bdi> أو <bdi class="ltr">Medicine_Batch.zip</bdi>.</p>

      <div class="seg-tabs" style="margin-bottom:12px;">
        <button class="seg-btn ${impState.category === 'drug' ? 'active' : ''}" data-imp-cat="drug" type="button">دفعة أدوية (Drugs)</button>
        <button class="seg-btn ${impState.category === 'cosmetic' ? 'active' : ''}" data-imp-cat="cosmetic" type="button">دفعة Cosmetics</button>
      </div>

      <input type="file" id="imp-file-input" accept=".zip,.xlsx,.csv" class="input" style="padding-top:12px;" />
      <div style="margin-top:10px;">
        <button class="btn btn-ghost btn-sm" id="btn-dl-template" type="button">تحميل نموذج CSV فارغ</button>
      </div>
    </section>

    ${p ? `
      <section class="card">
        <h2 class="section-title">معاينة قبل الحفظ</h2>
        <div class="stat-grid tabular" style="margin-bottom:12px;">
          <div class="stat-tile"><div class="stat-val" style="color:var(--success);">${p.newVariants.length}</div><div class="stat-lbl">أصناف جديدة</div></div>
          <div class="stat-tile"><div class="stat-val" style="color:var(--primary);">${p.enrichments.length}</div><div class="stat-lbl">تكميل نواقص</div></div>
          <div class="stat-tile"><div class="stat-val" style="color:var(--warning);">${p.conflicts.length}</div><div class="stat-lbl">تعارضات</div></div>
        </div>
        <p class="text-muted tabular" style="font-size:13px;margin:0 0 12px;">
          براندات جديدة: ${p.newBrands.length} · مكرر تم تخطيه: ${p.duplicatesSkipped} · مرفوض: ${p.rejected.length} · قيم حُوّلت لفارغ: ${p.convertedEmptyCount}
        </p>

        ${p.conflicts.length > 0 ? `
          <div style="margin-bottom:12px;">
            <h3 style="font-size:15px;margin:0 0 8px;">مركز مراجعة التعارضات (${p.conflicts.length})</h3>
            ${p.conflicts.slice(0, 15).map((c) => `
              <div class="detail-row" style="flex-direction:column;align-items:stretch;">
                <div><bdi class="ltr" style="font-weight:700;">${esc(c.brandName)}</bdi> <span class="text-subtle">(صف ${c.rowNum})</span></div>
                ${c.type === 'BRAND_CODE'
                  ? `<div style="font-size:13px;color:var(--error);">${esc(c.reason)}: الحالي (${esc(c.existing)}) vs الجديد (${esc(c.incoming)})</div>`
                  : `<div style="font-size:13px;">${c.fields.map((f) => `${esc(f.field)}: <b>${esc(f.existing)}</b> ← <b>${esc(f.incoming)}</b>`).join(' | ')}</div>
                     <label class="toggle-row" style="min-height:32px;font-size:13px;">
                       <input type="checkbox" data-accept-cf="${c.rowNum}" ${impState.acceptedConflicts.has(c.rowNum) ? 'checked' : ''} />
                       <span>اعتماد القيم الجديدة لهذا الصنف</span>
                     </label>`}
              </div>
            `).join('')}
          </div>
        ` : ''}

        <div class="btn-row">
          <button class="btn btn-primary" style="flex:1;" id="btn-commit-imp" type="button">تأكيد وحفظ الدفعة</button>
          <button class="btn btn-ghost" id="btn-cancel-imp" type="button">إلغاء</button>
        </div>
      </section>
    ` : ''}
  `;

  return {
    html,
    bind: () => {
      document.querySelectorAll('[data-imp-cat]').forEach((b) => {
        b.addEventListener('click', () => {
          impState.category = b.getAttribute('data-imp-cat') || 'drug';
          onRerender();
        });
      });
      document.getElementById('btn-dl-template')?.addEventListener('click', downloadTemplateCsv);
      document.getElementById('imp-file-input')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const res = await prepareImportFile(file, impState.category);
        if (!res.ok) { showToast(res.error); return; }
        impState.plan = res.plan;
        impState.imageFiles = res.imageFiles;
        impState.acceptedConflicts = new Set();
        onRerender();
      });
      document.querySelectorAll('[data-accept-cf]').forEach((cb) => {
        cb.addEventListener('change', (e) => {
          const rNum = Number(cb.getAttribute('data-accept-cf'));
          if (e.target.checked) impState.acceptedConflicts.add(rNum);
          else impState.acceptedConflicts.delete(rNum);
        });
      });
      document.getElementById('btn-commit-imp')?.addEventListener('click', async () => {
        if (!impState.plan) return;
        const res = await commitImportPlan(impState.plan, impState.imageFiles, impState.acceptedConflicts);
        if (res.ok) {
          impState.plan = null;
          impState.imageFiles = new Map();
          showToast(`تم الحفظ بنجاح: ${res.added} صنف جديد، ${res.enriched} تم تكميله.`);
          onRerender();
        }
      });
      document.getElementById('btn-cancel-imp')?.addEventListener('click', () => {
        impState.plan = null;
        onRerender();
      });
    }
  };
}

export async function renderHealthSection(onRerender) {
  const hc = await runHealthCheck();
  const html = `
    <section class="card">
      <h2 class="section-title">فحص صحة قاعدة البيانات</h2>
      <div class="detail-row"><span>إجمالي الصور المخزنة</span><b class="tabular">${hc.totalImages}</b></div>
      <div class="detail-row"><span>أصناف بدون صورة</span><b class="tabular">${hc.missingImages}</b></div>
      <div class="detail-row"><span>صور يتيمة (غير مرتبطة بأي دواء)</span><b class="tabular">${hc.orphanImages.length}</b></div>
      <div class="detail-row"><span>مراجع براند مكسورة</span><b class="tabular">${hc.brokenBrandRefs.length}</b></div>
      ${hc.orphanImages.length > 0 ? `<button class="btn btn-tonal btn-block" id="btn-clean-orphans" type="button" style="margin-top:12px;">تنظيف الصور اليتيمة (${hc.orphanImages.length})</button>` : ''}
    </section>
  `;
  return {
    html,
    bind: () => {
      document.getElementById('btn-clean-orphans')?.addEventListener('click', async () => {
        const res = await cleanOrphanImages();
        showToast(`تم تنظيف ${res.removed} صورة غير مستخدمة.`);
        onRerender();
      });
    }
  };
}
