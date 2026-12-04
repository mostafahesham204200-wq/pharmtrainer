// Service-level tests: `node tests/services.mjs` (or `npm run test:services`).
// Runs on the in-memory store used automatically when `indexedDB` is undefined (Node).
// NOTE: memory mode does NOT enforce IndexedDB UNIQUE indexes — those are covered by the browser E2E checklist.
import { initDatabase, getAll, runAtomicBatch } from '../src/data/db.js';
import { getDashboardSummary } from '../src/data/repositories.js';
import { writeZipStore } from '../src/data/zipCodec.js';
import { encryptSecret, decryptSecret } from '../src/data/secretBox.js';
import {
  saveVariant, softDeleteVariant, restoreVariant, permanentDeleteVariant, getEnrichedLibrary,
  renameTaxonomy, rekeyVariantsIfNeeded, getTrashItems, setVariantForceComplete
} from '../src/services/databaseService.js';
import { startTrainingBatch, recordAttempt, getActiveSession, abandonSession } from '../src/services/trainingService.js';
import { prepareImportFile, commitImportPlan } from '../src/services/importService.js';
import { exportBackupZip, previewBackupZip, restoreBackupZip } from '../src/services/backupService.js';
import {
  getAiConfig, saveAiConfig, protectApiKey, unlockApiKey, lockApiKey, removeApiKeyProtection, clearAiApiKey
} from '../src/services/ai/aiService.js';

const STORES = ['brands', 'variants', 'drugClasses', 'indications', 'images', 'cards', 'attempts', 'sessions', 'auditLog', 'settings', 'aiConfig'];
const keyOf = (s, r) => (s === 'settings' || s === 'aiConfig' ? r.key : r.id);

async function wipe() {
  const ops = [];
  for (const s of STORES) for (const r of await getAll(s)) ops.push({ store: s, op: 'delete', key: keyOf(s, r) });
  if (ops.length) await runAtomicBatch(STORES, ops);
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await wipe(); await fn(); passed++; console.log('PASS:', name); }
  catch (e) { failed++; console.error('FAIL:', name, '->', e.stack || e.message); }
}
function eq(a, b, msg = '') { if (a !== b) throw new Error(`${msg} expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function ok(c, msg = 'assertion failed') { if (!c) throw new Error(msg); }

const drug = (o = {}) => ({ brandName: 'Panadol', strength: '500 mg', dosageForm: 'Tablet', activeIngredient: 'Paracetamol',
  drugClassLabel: 'Analgesic', indicationLabel: 'Pain', ...o });

const init = await initDatabase();
eq(init.mode, 'memory', 'should run in memory mode');

await test('saveVariant: creates brand/class/indication and enriched item', async () => {
  const r = await saveVariant(drug());
  ok(r.ok, r.error);
  eq((await getAll('brands')).length, 1);
  eq((await getAll('drugClasses')).length, 1);
  const { items } = await getEnrichedLibrary();
  eq(items.length, 1);
  eq(items[0].brandName, 'Panadol');
  eq(items[0].drugClassLabel, 'Analgesic');
});

await test('saveVariant: duplicate (incl. "1 gm" vs "1 g") is rejected', async () => {
  ok((await saveVariant(drug({ strength: '1 g' }))).ok);
  const dup = await saveVariant(drug({ strength: '1 gm' }));
  ok(!dup.ok, 'duplicate must fail');
  eq((await getAll('variants')).length, 1);
});

await test('saveVariant: brand code conflicts are rejected', async () => {
  ok((await saveVariant(drug({ brandCode: 'A1' }))).ok);
  const r = await saveVariant(drug({ brandName: 'Other', brandCode: 'A1' }));
  ok(!r.ok);
  ok(!(await saveVariant(drug({ strength: '1 g', brandCode: 'B2' }))).ok, 'second code for same brand');
});

await test('saveVariant: blank brand rejected, edit keeps id and does not duplicate', async () => {
  ok(!(await saveVariant(drug({ brandName: '  ' }))).ok);
  const a = await saveVariant(drug());
  const b = await saveVariant(drug({ id: a.data.id, indicationLabel: 'Fever' }));
  ok(b.ok, b.error);
  eq(b.data.id, a.data.id);
  eq((await getAll('variants')).length, 1);
});

await test('saveVariant: same image uploaded twice is stored once (sha256 reuse)', async () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const f = () => new File([bytes], 'x.jpg', { type: 'image/jpeg' });
  const a = await saveVariant(drug({ imageFile: f() }));
  const b = await saveVariant(drug({ brandName: 'Adol', imageFile: f() }));
  ok(a.ok && b.ok, a.error || b.error);
  eq((await getAll('images')).length, 1);
  eq(a.data.imageId, b.data.imageId);
});

await test('soft delete → trash → restore, and restore conflict', async () => {
  const a = await saveVariant(drug());
  ok((await softDeleteVariant(a.data.id)).ok !== false);
  eq((await getEnrichedLibrary()).items.length, 0);
  eq((await getTrashItems()).length >= 1, true);
  await saveVariant(drug()); // same identity re-created while the old one sits in trash
  const r = await restoreVariant(a.data.id);
  ok(r && r.ok === false, 'restore must report a conflict');
  eq((await getEnrichedLibrary()).items.length, 1);
});

await test('permanentDeleteVariant removes the row', async () => {
  const a = await saveVariant(drug());
  await softDeleteVariant(a.data.id);
  await permanentDeleteVariant(a.data.id);
  eq((await getAll('variants')).length, 0);
});

await test('renameTaxonomy: success and duplicate error', async () => {
  await saveVariant(drug());
  await saveVariant(drug({ brandName: 'Other', drugClassLabel: 'NSAID' }));
  const [c1, c2] = await getAll('drugClasses');
  ok((await renameTaxonomy('drugClasses', c1.id, 'Pain killer')).ok);
  const dup = await renameTaxonomy('drugClasses', c2.id, 'pain killer');
  ok(!dup.ok);
});

await test('rekeyVariantsIfNeeded re-computes legacy dedupe keys', async () => {
  const a = await saveVariant(drug({ strength: '1 g' }));
  const v = (await getAll('variants'))[0];
  await runAtomicBatch(['variants'], [{ store: 'variants', op: 'put', value: { ...v, activeDedupeKey: 'legacy-key' } }]);
  await rekeyVariantsIfNeeded();
  const after = (await getAll('variants'))[0];
  ok(after.activeDedupeKey !== 'legacy-key', 'key should be recomputed');
  ok(!(await saveVariant(drug({ strength: '1 gm' }))).ok, 'dup detection works after rekey');
  eq(a.ok, true);
});

async function seedTen() {
  const names = ['Panadol', 'Adol', 'Brufen', 'Cataflam', 'Augmentin', 'Zithromax', 'Nexium', 'Losec', 'Concor', 'Lantus'];
  for (const [i, n] of names.entries()) {
    const r = await saveVariant(drug({ brandName: n, activeIngredient: `Ingredient${i}`, drugClassLabel: `Class${i % 3}`,
      indicationLabel: `Ind${i % 4}`, refrigerated: n === 'Lantus' }));
    ok(r.ok, r.error);
  }
}

await test('training: start → record attempts → completes; cards & attempts persisted', async () => {
  await seedTen();
  const res = await startTrainingBatch({ mode: 'mixed', count: 5, category: 'drug' });
  ok(res.ok, 'batch should start');
  let session = res.session;
  eq((await getActiveSession()).id, session.id);
  for (const q of session.questions) {
    const out = await recordAttempt(session, q, { correct: true, answerGiven: q.answer }, 3000);
    session = out.updatedSession;
  }
  eq(session.status, 'completed');
  eq(session.results.length, session.questions.length);
  eq((await getAll('attempts')).length, session.questions.length);
  ok((await getAll('cards')).length > 0);
  eq(await getActiveSession(), null);
});

await test('training: abandonSession closes an active session', async () => {
  await seedTen();
  const { session } = await startTrainingBatch({ mode: 'mixed', count: 3, category: 'drug' });
  await abandonSession(session);
  eq(await getActiveSession(), null);
});

await test('training: empty library yields ok:false', async () => {
  const r = await startTrainingBatch({ mode: 'mixed', count: 5, category: 'drug' });
  eq(r.ok, false);
});

const CSV = 'Brand Name,Strength,Dosage Form,Active Ingredient,Drug Class,Primary Indication,Refrigeration Required\n' +
  'Panadol,500 mg,Tablet,Paracetamol,Analgesic,Pain,No\n' +
  'Lantus,100 IU/mL,Pen,Insulin glargine,Insulin,Diabetes,Yes\n';

await test('import: CSV → commit → re-import skips duplicates', async () => {
  const file = new File([CSV], 'drugs.csv', { type: 'text/csv' });
  const p = await prepareImportFile(file, 'drug');
  ok(p.ok, p.error);
  const c = await commitImportPlan(p.plan, p.imageFiles);
  ok(c.ok !== false, 'commit');
  eq((await getAll('variants')).length, 2);
  eq((await getAll('variants')).filter((v) => v.refrigerated).length, 1);
  const p2 = await prepareImportFile(new File([CSV], 'again.csv'), 'drug');
  await commitImportPlan(p2.plan, p2.imageFiles);
  eq((await getAll('variants')).length, 2, 'no duplicates after re-import');
});

await test('import: ZIP with CSV works; unsupported extension is rejected', async () => {
  const blob = writeZipStore([{ name: 'data.csv', data: new TextEncoder().encode(CSV) }]);
  const p = await prepareImportFile(new File([blob], 'bundle.zip'), 'drug');
  ok(p.ok, p.error);
  await commitImportPlan(p.plan, p.imageFiles);
  eq((await getAll('variants')).length, 2);
  ok(!(await prepareImportFile(new File(['x'], 'a.txt'), 'drug')).ok);
});

await test('backup: export → preview → replace round-trip; API key excluded by default', async () => {
  await seedTen();
  await saveAiConfig({ enabled: true, apiKey: 'SECRET-KEY-123', model: 'm1' });
  const { blob, manifest } = await exportBackupZip();
  eq(manifest.includesApiKey, false);
  const file = new File([blob], 'b.zip');
  const text = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
  ok(!text.includes('SECRET-KEY-123'), 'key must not leak into the backup');
  const parsed = await previewBackupZip(file);
  ok(parsed.ok, parsed.error);
  await softDeleteVariant((await getAll('variants'))[0].id);
  await permanentDeleteVariant((await getAll('variants'))[0].id);
  const r = await restoreBackupZip(parsed, 'replace');
  ok(r.ok);
  eq(r.brandsCount, 10);
  eq((await getAiConfig()).apiKey, 'SECRET-KEY-123', 'local key survives restore');
});

await test('backup: merge is idempotent (no duplicates) and imports new rows', async () => {
  await seedTen();
  const { blob } = await exportBackupZip();
  const parsed = await previewBackupZip(new File([blob], 'b.zip'));
  await saveVariant(drug({ brandName: 'LocalOnly', strength: '5 mg' }));
  const r = await restoreBackupZip(parsed, 'merge');
  ok(r.ok);
  eq((await getAll('brands')).length, 11);
  eq((await getAll('variants')).length, 11);
  await restoreBackupZip(parsed, 'merge');
  eq((await getAll('variants')).length, 11, 'second merge adds nothing');
});

await test('backup: corrupted ZIP and tampered checksum are refused', async () => {
  await seedTen();
  ok(!(await previewBackupZip(new File(['not a zip'], 'x.zip'))).ok);
  const { blob } = await exportBackupZip();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const needle = new TextEncoder().encode('Panadol');
  const i = bytes.findIndex((_, k) => needle.every((b, j) => bytes[k + j] === b));
  ok(i > 0, 'Panadol found in backup table');
  bytes[i] = bytes[i] ^ 0x01;
  const res = await previewBackupZip(new File([bytes], 'bad.zip'));
  ok(!res.ok, 'tampering must be detected');
});

await test('training: active_ingredient attaches imageId; image mode never asks brandName', async () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const f = new File([bytes], 'box.jpg', { type: 'image/jpeg' });
  await saveVariant(drug({ brandName: 'Panadol', activeIngredient: 'Paracetamol', indicationLabel: 'Pain', imageFile: f }));
  await saveVariant(drug({ brandName: 'Brufen', activeIngredient: 'Ibuprofen', indicationLabel: 'Inflammation' }));
  const ing = await startTrainingBatch({ mode: 'active_ingredient', batchSize: 5, category: 'drug' });
  ok(ing.ok);
  const pQ = ing.session.questions.find((q) => q.brandName === 'Panadol');
  ok(Boolean(pQ.imageId) && !pQ.imageOnly, 'Panadol question should carry imageId alongside brandName');
  await abandonSession(ing.session);

  const img = await startTrainingBatch({ mode: 'image', batchSize: 5, category: 'drug' });
  ok(img.ok);
  eq(img.session.questions.length, 1);
  eq(img.session.questions[0].imageOnly, true);
  ok(img.session.questions[0].answer !== 'Panadol', 'image mode must not ask for Brand Name');
});

await test('forceComplete + broadCategory + brandCode edit + examMode review metadata', async () => {
  const s = await saveVariant({ brandName: 'Streptoquin', dosageForm: 'Tablets', drugClassLabel: 'Antibiotic (Anti-diarrheal)', indicationLabel: 'Infectious diarrhea', brandCode: 'MED_100' });
  ok(s.ok, s.error);
  eq((await getDashboardSummary()).incompleteCount, 1); // missing strength & image
  await setVariantForceComplete(s.data.id, true);
  eq((await getDashboardSummary()).incompleteCount, 0); // forceComplete overrides missing fields!
  const { items } = await getEnrichedLibrary();
  eq(items[0].missing.length, 0);
  eq(items[0].broadCategory, 'Antibiotics & Anti-infectives');

  // Edit brandCode on existing brand succeeds
  const ed = await saveVariant({ id: s.data.id, brandName: 'Streptoquin', dosageForm: 'Tablets', drugClassLabel: 'Antibiotic (Anti-diarrheal)', indicationLabel: 'Infectious diarrhea', brandCode: 'MED_200', forceComplete: true });
  ok(ed.ok, ed.error);
  eq((await getEnrichedLibrary()).items[0].brandCode, 'MED_200');

  // Exam Mode stores variantId, prompt, and examMode flag for final review + deep link
  await saveVariant(drug({ brandName: 'Antodine', drugClassLabel: 'H2 Receptor Antagonist', indicationLabel: 'GERD' }));
  const ex = await startTrainingBatch({ mode: 'drug_class', batchSize: 5, category: 'drug', examMode: true });
  ok(ex.ok);
  eq(ex.session.examMode, true);
  const { updatedSession } = await recordAttempt(ex.session, ex.session.questions[0], { correct: false, answerGiven: 'WrongClass' }, 1200);
  ok(Boolean(updatedSession.results[0].variantId), 'variantId stored for deep link');
  ok(Boolean(updatedSession.results[0].prompt), 'prompt stored for exam review');
});

await test('secretBox: round-trip and wrong passphrase', async () => {
  const box = await encryptSecret('AIza-test', 'pass-123');
  eq(await decryptSecret(box, 'pass-123'), 'AIza-test');
  let threw = false;
  try { const r = await decryptSecret(box, 'wrong'); threw = !r; } catch { threw = true; }
  ok(threw, 'wrong passphrase must fail');
});

await test('aiService: protect → locked after lock → unlock → remove protection', async () => {
  await saveAiConfig({ enabled: true, apiKey: 'KEY-XYZ' });
  ok(!(await protectApiKey('abc')).ok, 'short passphrase rejected');
  ok((await protectApiKey('secret-pass')).ok);
  const rows = await getAll('aiConfig');
  eq(rows.find((r) => r.key === 'apiKey').value, '', 'plain key wiped from storage');
  ok(rows.some((r) => r.key === 'apiKeyEnc'));
  lockApiKey();
  let cfg = await getAiConfig();
  eq(cfg.locked, true); eq(cfg.apiKey, '');
  ok(!(await unlockApiKey('nope')).ok);
  ok((await unlockApiKey('secret-pass')).ok);
  cfg = await getAiConfig();
  eq(cfg.apiKey, 'KEY-XYZ'); eq(cfg.locked, false);
  ok((await removeApiKeyProtection()).ok !== false);
  lockApiKey();
  cfg = await getAiConfig();
  eq(cfg.apiKey, 'KEY-XYZ', 'plain key restored after removing protection');
  await clearAiApiKey();
  eq((await getAiConfig()).apiKey, '');
});

console.log(`\nServices: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
