// Optional browser E2E (needs `npm i playwright` outside the project and a server: `npm run serve` on port 8099 -> adjust URL).
import { chromium } from 'playwright';
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, acceptDownloads: true }); const p = await ctx.newPage();
const errs = [];
p.on('pageerror', e => errs.push('PAGEERR ' + e.message)); p.on('dialog', d => { errs.push('DIALOG ' + d.message()); d.dismiss(); });
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
await p.addInitScript(() => { window.speechSynthesis?.cancel?.(); });
await p.goto('http://localhost:8099/index.html'); await p.waitForTimeout(1200);
await p.evaluate(async () => { const r = await import('/src/data/repositories.js'); await r.loadSampleDataset(); });
// give some drugs images + lasa pairs
await p.evaluate(async () => {
  const m = await import('/src/services/databaseService.js');
  for (const [n, a] of [['Lamictal', 'Lamotrigine'], ['Lamisil', 'Terbinafine']]) await m.saveVariant({ brandName: n, strength: '25 mg', dosageForm: 'Tablet', activeIngredient: a, drugClassLabel: 'X' + a, indicationLabel: 'Y' + a });
});
// same image on two drugs (UNIQUE sha256 index in real IDB)
const imgRes = await p.evaluate(async () => {
  const m = await import('/src/services/databaseService.js'); const db = await import('/src/data/db.js');
  const bin = await (await fetch('/assets/icon-192.png')).blob();
  const mk = () => new File([bin], 'same.png', { type: 'image/png' });
  const base = { strength: '9 mg', dosageForm: 'Tablet', category: 'drug' };
  const r1 = await m.saveVariant({ ...base, brandName: 'ImgOne', activeIngredient: 'Aaa', drugClassLabel: 'C1', indicationLabel: 'I1', imageFile: mk() });
  const r2 = await m.saveVariant({ ...base, brandName: 'ImgTwo', activeIngredient: 'Bbb', drugClassLabel: 'C2', indicationLabel: 'I2', imageFile: mk() });
  const r3 = await m.saveVariant({ ...base, brandName: 'ImgThree', activeIngredient: 'Ccc', drugClassLabel: 'C2', indicationLabel: 'I2', imageFile: new File([await (await fetch('/assets/icon-512.png')).blob()], 'o.png', { type: 'image/png' }) });
  return { r1: r1.ok || r1.error, r2: r2.ok || r2.error, r3: r3.ok || r3.error, images: (await db.getAll('images')).length };
});
console.log('same image twice:', JSON.stringify(imgRes));

async function runMode(mode) {
  await p.evaluate(() => { location.hash = '#training'; }); await p.waitForTimeout(500);
  if (await p.locator('#btn-back-setup').count()) await p.click('#btn-back-setup');
  await p.waitForTimeout(300);
  await p.selectOption('#tr-mode', mode); await p.waitForTimeout(300);
  if (!(await p.locator('#btn-start-quiz').count())) return mode + ': not eligible';
  await p.selectOption('#tr-size', '10');
  await p.click('#btn-start-quiz'); await p.waitForTimeout(400);
  let answered = 0;
  let sideBySideSeen = 0, imgOnlySeen = 0, brandLeakedInImg = 0;
  for (let i = 0; i < 25; i++) {
    if (await p.locator('#btn-next-batch').count()) break;
    if (await p.locator('#btn-next-q').count()) { await p.click('#btn-next-q'); await p.waitForTimeout(150); continue; }
    if (await p.locator('.quiz-brand-media img').count()) sideBySideSeen++;
    if (await p.locator('.quiz-img-wrap img').count()) {
      imgOnlySeen++;
      const opts = await p.locator('[data-mcq-opt]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mcq-opt')));
      if (opts.some((o) => ['ImgOne', 'ImgTwo', 'ImgThree'].includes(o || ''))) brandLeakedInImg++;
    }
    if (await p.locator('[data-mcq-opt]').count()) { await p.locator('[data-mcq-opt]').first().click(); answered++; }
    else if (await p.locator('#audio-input').count()) { await p.fill('#audio-input', 'zzz'); await p.locator('#audio-form button[type=submit]').click(); answered++; }
    else if (await p.locator('#chip-input').count()) { await p.fill('#chip-input', 'zzz'); await p.click('#btn-add-chip'); await p.click('#btn-submit-set'); answered++; }
    else { await p.waitForTimeout(200); }
    await p.waitForTimeout(200);
  }
  await p.waitForTimeout(300);
  const summary = await p.locator('#btn-next-batch').count();
  return `${mode}: answered ${answered}, sideBySide=${sideBySideSeen}, imgOnly=${imgOnlySeen}, brandLeaked=${brandLeakedInImg}, summary ${summary ? 'shown' : 'MISSING'}`;
}
for (const m of ['active_ingredient', 'drug_class', 'brand_to_indication', 'image', 'audio', 'indication_to_brand', 'lasa', 'refrigerated', 'weakness', 'mixed']) console.log(await runMode(m));

// resume active session after reload
await p.evaluate(() => { location.hash = '#training'; }); await p.waitForTimeout(400);
if (await p.locator('#btn-back-setup').count()) await p.click('#btn-back-setup');
await p.selectOption('#tr-mode', 'drug_class'); await p.click('#btn-start-quiz'); await p.waitForTimeout(400);
await p.locator('[data-mcq-opt]').first().click(); await p.waitForTimeout(200);
await p.reload(); await p.waitForTimeout(1500);
await p.evaluate(() => { location.hash = '#training'; }); await p.waitForTimeout(600);
const hasSession = await p.evaluate(async () => (await (await import('/src/services/trainingService.js')).getActiveSession()) ? true : false);
console.log('active session persisted after reload:', hasSession, '| page shows quiz/resume UI:', (await p.locator('#btn-exit-quiz, #btn-next-q, [data-mcq-opt]').count()) > 0);

// AI key protection in real IDB
const ai = await p.evaluate(async () => {
  const a = await import('/src/services/ai/aiService.js'); const db = await import('/src/data/db.js');
  await a.saveAiConfig({ apiKey: 'AIzaTEST' });
  const pr = await a.protectApiKey('pass-1234'); const raw = (await db.getAll('aiConfig')).find(r => r.key === 'apiKey').value;
  a.lockApiKey(); const locked = (await a.getAiConfig()).locked;
  const bad = await a.unlockApiKey('wrong-pw'); const good = await a.unlockApiKey('pass-1234');
  return { protectOk: pr.ok, rawPlain: raw, locked, bad: bad.ok, good: good.ok, key: (await a.getAiConfig()).apiKey };
});
console.log('ai protect:', JSON.stringify(ai));

// Settings screen renders with protected key
await p.evaluate(() => { location.hash = '#settings'; }); await p.waitForTimeout(800);
await p.screenshot({ path: '/tmp/pw/settings.png' });

// backup merge/replace in real IDB with unique indexes
const bk = await p.evaluate(async () => {
  const m = await import('/src/services/backupService.js'); const db = await import('/src/data/db.js');
  const r = await m.exportBackupZip(); const f = new File([r.blob], 'b.zip');
  const c0 = { b: (await db.getAll('brands')).length, v: (await db.getAll('variants')).length, i: (await db.getAll('images')).length };
  const mg = await m.restoreBackupZip(await m.previewBackupZip(f), 'merge');
  const c1 = { b: (await db.getAll('brands')).length, v: (await db.getAll('variants')).length, i: (await db.getAll('images')).length };
  const rp = await m.restoreBackupZip(await m.previewBackupZip(f), 'replace');
  const c2 = { b: (await db.getAll('brands')).length, v: (await db.getAll('variants')).length, i: (await db.getAll('images')).length };
  return { c0, c1, c2, mergeOk: mg.ok, replaceOk: rp.ok };
});
console.log('backup:', JSON.stringify(bk));

// other screens render w/o error
for (const h of ['#home', '#library', '#stats', '#assistant', '#more', '#settings']) { await p.evaluate(x => { location.hash = x; }, h); await p.waitForTimeout(500); }
console.log('errors:\n' + (errs.join('\n') || 'none'));
await p.goto('http://localhost:8099/tests/run.html'); await p.waitForTimeout(1500);
console.log(await p.innerText('#summary'), '|', (await p.locator('.fail').count()) + ' failed');
await b.close();
