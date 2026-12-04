// Shared test cases: run in the browser (tests/run.html) and in Node (node tests/run.mjs).
import { normalizeUnit, cleanOptionalField } from '../src/domain/normalize.js';
import { buildBrandKey, buildVariantDedupeKey, validateBrandCode } from '../src/domain/identity.js';
import { getMissingFields, filterLibraryItems } from '../src/domain/search.js';
import { planImport } from '../src/domain/importPlanner.js';
import { matchBrandAnswer, gradeBrandSet, editDistance, matchAnyBrandRecall } from '../src/domain/matcher.js';
import { createCard, reviewCard, rateAnswer } from '../src/domain/scheduler.js';
import { generateQuizBatch, checkEligibility } from '../src/domain/quiz.js';
import { computeProgressStats } from '../src/domain/stats.js';
import { sanitizeAiConfigForBackup, mergeAiConfigOnRestore, validateBackupManifest, planMerge } from '../src/domain/backupSchema.js';
import { buildGroundedContext, buildSystemInstruction, renderSafeMarkdown } from '../src/domain/grounding.js';
import { sniffImageMime, fitWithin } from '../src/data/imageProcessor.js';
import { nameSimilarity, findLookalikes, mayShareIngredient } from '../src/domain/lasa.js';
import { normalizeSearch } from '../src/domain/normalize.js';
import { matchMentionedRecords } from '../src/domain/grounding.js';
import { BROAD_CATEGORIES, resolveBroadCategory } from '../src/domain/categories.js';
import { esc } from '../src/ui/utils/html.js';

export function defineTests(test, assertEq) {
test('normalizeUnit equates "500 mg" and "500mg" and "1 gm" -> "1g"', () => {
      assertEq(normalizeUnit('500 mg'), '500mg');
      assertEq(normalizeUnit('1 gm'), '1g');
    });
    test('cleanOptionalField converts N/A, -, ? to undefined', () => {
      assertEq(cleanOptionalField('N/A').value, undefined);
      assertEq(cleanOptionalField('N/A').convertedEmpty, true);
      assertEq(cleanOptionalField('-').value, undefined);
      assertEq(cleanOptionalField('  50 mg ').value, '50 mg');
    });
    test('buildVariantDedupeKey keeps empty segments', () => {
      assertEq(buildVariantDedupeKey('Actifast', '50 mg', 'Tablets'), 'actifast|50mg|tablets');
      assertEq(buildVariantDedupeKey('BloomVille', undefined, 'Tablets'), 'bloomville||tablets');
    });
    test('validateBrandCode enforces 1:1 brand-to-code mapping', () => {
      const existing = [{ id: '1', name: 'Actifast', nameKey: buildBrandKey('Actifast'), brandCode: 'MED_0001' }];
      assertEq(validateBrandCode(existing, 'Actifast', 'MED_0001').ok, true);
      assertEq(validateBrandCode(existing, 'Cataflam', 'MED_0001').ok, false);
      assertEq(validateBrandCode(existing, 'Actifast', 'MED_9999').ok, false);
    });
    test('getMissingFields detects missing optional fields accurately', () => {
      const m = getMissingFields({ refrigerated: false, strength: '50 mg' });
      assertEq(m.includes('image'), true);
      assertEq(m.includes('class'), true);
      assertEq(m.includes('strength'), false);
    });
    test('filterLibraryItems sorts A->Z and filters fridge / query', () => {
      const sample = [
        { brandName: 'Mixtard', refrigerated: true, missing: [] },
        { brandName: 'Actifast', refrigerated: false, missing: ['image'] }
      ];
      const all = filterLibraryItems(sample, {});
      assertEq(all[0].brandName, 'Actifast');
      const fridge = filterLibraryItems(sample, { filter: 'fridge' });
      assertEq(fridge.length, 1);
      assertEq(fridge[0].brandName, 'Mixtard');
    });

    test('planImport plans new, enrichment, conflict, and skips duplicates', () => {
      const db = {
        brands: [{ id: 'b1', name: 'Actifast', nameKey: 'actifast', brandCode: 'MED_0001' }],
        variants: [{ id: 'v1', brandId: 'b1', strength: '50 mg', dosageForm: 'Tablets', refrigerated: false, activeDedupeKey: 'actifast|50mg|tablets' }],
        classes: [], indications: []
      };
      const rows = [
        { 'Medicine ID': 'MED_0001', 'Brand Name': 'Actifast', Strength: '50 mg', 'Dosage Form': 'Tablets', 'Active Ingredient': 'Diclofenac', 'Refrigeration Required': 'No' },
        { 'Medicine ID': 'MED_0002', 'Brand Name': 'CeraVe', Strength: 'N/A', 'Dosage Form': 'Cleanser', 'Refrigeration Required': 'No' }
      ];
      const plan = planImport(rows, db, { defaultCategory: 'cosmetic' });
      assertEq(plan.enrichments.length, 1);
      assertEq(plan.newVariants.length, 1);
      assertEq(plan.newVariants[0].category, 'cosmetic');
      assertEq(plan.convertedEmptyCount, 1);
    });

    test('matchBrandAnswer tolerates minor typo but rejects another real brand', () => {
      const brands = ['Actifast', 'Cataflam', 'Catafast'];
      assertEq(matchBrandAnswer('Actifas', 'Actifast', brands).status, 'almost');
      assertEq(matchBrandAnswer('Catafast', 'Cataflam', brands).status, 'wrong');
    });

    test('gradeBrandSet calculates partial score, missed, and extra accurately', () => {
      const g = gradeBrandSet(['Actifast'], ['Actifast', 'Cataflam']);
      assertEq(g.correct, false);
      assertEq(g.partialScore, 0.5);
      assertEq(g.missed.length, 1);
    });

    test('SM-2 scheduler increases interval on good and resets on again', () => {
      const c0 = createCard('b1', 'class', 1000);
      const c1 = reviewCard(c0, 'good', 1000);
      assertEq(c1.intervalDays, 1);
      const c2 = reviewCard(c1, 'again', 2000);
      assertEq(c2.lapses, 1);
      assertEq(c2.reps, 0);
    });

    test('generateQuizBatch separates drugs and cosmetics and never produces duplicate options', () => {
      const items = [
        { id: '1', brandId: 'b1', brandName: 'Actifast', drugClassLabel: 'NSAIDs', category: 'drug', refrigerated: false },
        { id: '2', brandId: 'b2', brandName: 'Augmentin', drugClassLabel: 'Penicillin', category: 'drug', refrigerated: false },
        { id: '3', brandId: 'b3', brandName: 'CeraVe', drugClassLabel: 'Cleanser', category: 'cosmetic', refrigerated: false }
      ];
      const batch = generateQuizBatch(items, { mode: 'drug_class', category: 'drug', batchSize: 10 });
      assertEq(batch.questions.length, 2);
      for (const q of batch.questions) {
        assertEq(new Set(q.options).size, q.options.length);
        assertEq(q.options.includes('Cleanser'), false);
      }
    });

    test('computeProgressStats groups unclassified variants under بدون تصنيف', () => {
      const st = computeProgressStats({
        attempts: [{ brandId: 'b1', brandNameSnapshot: 'BloomVille', facet: 'class', correct: false, ts: Date.now() }],
        cards: [], variants: [{ brandId: 'b1' }], classes: [], sessions: [], now: Date.now()
      });
      assertEq(st.byClass[0].label, 'بدون تصنيف');
      assertEq(st.repeatedMistakes[0].brandName, 'BloomVille');
    });

    test('backupSchema excludes API key by default and never overwrites existing key with empty', () => {
      const cfg = [{ key: 'enabled', value: true }, { key: 'apiKey', value: 'SECRET' }];
      const safe = sanitizeAiConfigForBackup(cfg, false);
      assertEq(safe.some((x) => x.key === 'apiKey'), false);
      const merged = mergeAiConfigOnRestore(safe, cfg);
      assertEq(merged.find((x) => x.key === 'apiKey')?.value, 'SECRET');
      assertEq(validateBackupManifest({ schemaVersion: 1, counts: {} }, 1).ok, true);
      assertEq(validateBackupManifest({ schemaVersion: 99, counts: {} }, 1).ok, false);
    });

    test('grounding includes only selected records and marks missing fields as not entered', () => {
      const ctx = buildGroundedContext([{ brandName: 'BloomVille', refrigerated: false }]);
      assertEq(ctx.includes('BloomVille'), true);
      assertEq(ctx.includes('Strength: not entered'), true);
      const sys = buildSystemInstruction([]);
      assertEq(sys.includes('من قاعدة بياناتك'), true);
      assertEq(sys.includes('معلومات عامة (AI)'), true);
    });

    test('renderSafeMarkdown escapes raw HTML script tags safely', () => {
      const out = renderSafeMarkdown('<scr' + 'ipt>alert(1)</scr' + 'ipt>**OK**');
      assertEq(out.includes('<script>'), false);
      assertEq(out.includes('<strong>OK</strong>'), true);
    });

    test('normalizeUnit handles aliases and spacing consistently', () => {
      assertEq(normalizeUnit('1 gm'), '1g');
      assertEq(normalizeUnit('1 g'), '1g');
      assertEq(normalizeUnit('1gm'), '1g');
      assertEq(normalizeUnit('250 MG'), '250mg');
      assertEq(normalizeUnit('5 mL'), '5ml');
      assertEq(normalizeUnit('10 mg / 5 ml'), '10mg/5ml');
      assertEq(normalizeUnit('100 µg'), '100mcg');
      assertEq(normalizeUnit('100 mcg'), '100mcg');
      assertEq(normalizeUnit('2.5 %'), '2.5%');
      assertEq(normalizeUnit('1000 IU'), '1000iu');
    });

    test('1 gm and 1 g produce the same variant dedupe key', () => {
      assertEq(buildVariantDedupeKey('Augmentin', '1 gm', 'Tablets'), buildVariantDedupeKey('Augmentin', '1 g', 'Tablets'));
    });

    test('esc() neutralises HTML metacharacters in text and attributes', () => {
      const out = esc('<img src=x onerror="a()">\'&');
      assertEq(/[<>"']/.test(out), false);
      assertEq(esc(undefined), '');
      assertEq(esc(5), '5');
    });

    test('rateAnswer: speed only upgrades MCQ; typos and typed answers never "easy"', () => {
      assertEq(rateAnswer({ kind: 'mcq' }, { correct: true }, 1000), 'easy');
      assertEq(rateAnswer({ kind: 'mcq' }, { correct: true }, 9000), 'good');
      assertEq(rateAnswer({ kind: 'audio_type' }, { correct: true, status: 'exact' }, 500), 'good');
      assertEq(rateAnswer({ kind: 'mcq' }, { correct: true, status: 'almost' }, 500), 'good');
      assertEq(rateAnswer({ kind: 'mcq' }, { correct: false }, 500), 'again');
    });

    test('sniffImageMime / fitWithin', () => {
      assertEq(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
      assertEq(sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])), 'image/png');
      assertEq(sniffImageMime(new Uint8Array([1, 2, 3])), 'application/octet-stream');
      const big = fitWithin(4000, 3000, 1024);
      assertEq(big.width, 1024); assertEq(big.height, 768);
      const small = fitWithin(200, 100, 1024);
      assertEq(small.width, 200); assertEq(small.height, 100);
    });

    const EMPTY = { brands: [], variants: [], drugClasses: [], indications: [], attempts: [], cards: [], sessions: [], settings: [], aiConfig: [], auditLog: [], images: [] };

    test('planMerge never duplicates a brand/variant that exists under another id and remaps history', () => {
      const existing = { ...EMPTY,
        brands: [{ id: 'B-local', name: 'Actifast', nameKey: 'actifast', updatedAt: 5 }],
        variants: [{ id: 'V-local', brandId: 'B-local', strength: '50 mg', activeDedupeKey: 'actifast|50mg|tablets', updatedAt: 5 }],
        settings: [{ key: 'theme', value: 'dark' }]
      };
      const incoming = { ...EMPTY,
        brands: [{ id: 'B-remote', name: 'Actifast', nameKey: 'actifast', updatedAt: 9 }, { id: 'B2', name: 'Cataflam', nameKey: 'cataflam', updatedAt: 1 }],
        drugClasses: [{ id: 'C1', label: 'NSAIDs', labelKey: 'nsaids', updatedAt: 1 }],
        variants: [
          { id: 'V-remote', brandId: 'B-remote', strength: '50 mg', activeDedupeKey: 'actifast|50mg|tablets', drugClassId: 'C1', updatedAt: 9 },
          { id: 'V2', brandId: 'B2', activeDedupeKey: 'cataflam||', updatedAt: 1 }
        ],
        attempts: [{ id: 'A1', brandId: 'B-remote', facet: 'class', correct: true, ts: 1 }],
        cards: [{ id: 'B-remote:class', brandId: 'B-remote', facet: 'class', updatedAt: 3 }],
        sessions: [{ id: 'S1', status: 'active' }],
        settings: [{ key: 'theme', value: 'light' }, { key: 'lastBackupAt', value: 1 }]
      };
      const { puts, stats } = planMerge(incoming, existing, []);
      assertEq((puts.brands || []).length, 1);                 // only Cataflam is new
      assertEq(puts.brands[0].name, 'Cataflam');
      assertEq(puts.variants.some((v) => v.id === 'V-remote'), false);
      const enriched = puts.variants.find((v) => v.id === 'V-local');
      assertEq(enriched.drugClassId, 'C1');                    // local twin gained the missing class
      assertEq(puts.attempts[0].brandId, 'B-local');           // history remapped to the surviving brand
      assertEq(puts.cards[0].id, 'B-local:class');
      assertEq(puts.sessions[0].status, 'completed');          // never resurrect an "active" session
      assertEq(puts.settings.length, 1);                       // local theme wins, only the missing key is added
      assertEq(puts.settings[0].key, 'lastBackupAt');
      assertEq(stats.added >= 3, true);
    });

    test('planMerge: same id keeps the most recently updated row', () => {
      const existing = { ...EMPTY, brands: [{ id: 'B', name: 'Old', nameKey: 'old', updatedAt: 10 }] };
      const stale = planMerge({ ...EMPTY, brands: [{ id: 'B', name: 'Older', nameKey: 'older', updatedAt: 5 }] }, existing, []);
      assertEq((stale.puts.brands || []).length, 0);
      const fresh = planMerge({ ...EMPTY, brands: [{ id: 'B', name: 'New', nameKey: 'new', updatedAt: 20 }] }, existing, []);
      assertEq(fresh.puts.brands[0].name, 'New');
    });

    const mk = (id, brandName, activeIngredient) => ({ id, brandId: 'b-' + id, brandName, activeIngredient, category: 'drug', refrigerated: false });

    test('LASA: finds classic look-alike pairs but never offers a same-molecule brand as a distractor', () => {
      const pool = [
        mk('1', 'Celebrex', 'Celecoxib'), mk('2', 'Celexa', 'Citalopram'), mk('3', 'Celebra', 'Celecoxib generic'),
        mk('4', 'Lamictal', 'Lamotrigine'), mk('5', 'Lamisil', 'Terbinafine'), mk('6', 'Panadol', 'Paracetamol')
      ];
      const alikes = findLookalikes(pool[0], pool).map((a) => a.item.brandName);
      assertEq(alikes.includes('Celexa'), true);
      assertEq(alikes.includes('Celebra'), false);   // shares "celecoxib": could be a valid answer
      assertEq(alikes.includes('Panadol'), false);   // not similar
      assertEq(findLookalikes(mk('9', 'Zyrtec', ''), pool).length, 0); // unknown ingredient -> no LASA question
      assertEq(nameSimilarity('Lamictal', 'Lamisil') > 0.5, true);
      assertEq(mayShareIngredient('Diclofenac', 'Diclofenac potassium'), true);
      assertEq(mayShareIngredient('Celecoxib', 'Citalopram'), false);
    });

    test('LASA quiz: ingredient is the subject, brand is among the options, no duplicates', () => {
      const items = [mk('1', 'Celebrex', 'Celecoxib'), mk('2', 'Celexa', 'Citalopram'), mk('4', 'Lamictal', 'Lamotrigine'), mk('5', 'Lamisil', 'Terbinafine'), mk('6', 'Panadol', 'Paracetamol')];
      const batch = generateQuizBatch(items, { mode: 'lasa', batchSize: 10 });
      assertEq(batch.questions.length, 4);            // Panadol has no look-alike -> excluded
      assertEq(batch.excludedCount, 1);
      for (const q of batch.questions) {
        assertEq(q.options.includes(q.answer), true);
        assertEq(new Set(q.options).size, q.options.length);
        assertEq(q.subject !== q.answer, true);
        assertEq(q.options.length >= 2, true);
      }
    });

    test('normalizeSearch folds Arabic variants and digits (search only)', () => {
      assertEq(normalizeSearch('أسبرين'), normalizeSearch('اسبرين'));
      assertEq(normalizeSearch('مُسَكِّن'), normalizeSearch('مسكن'));
      assertEq(normalizeSearch('ضغط الدم المرتفعة'), normalizeSearch('ضغط الدم المرتفعه'));
      assertEq(normalizeSearch('٥٠٠ mg'), '500 mg');
      const out = filterLibraryItems([
        { brandName: 'Aspirin', indicationLabel: 'مسكّن للألم', refrigerated: false, missing: [] },
        { brandName: 'Zocor', indicationLabel: 'دهون', refrigerated: false, missing: [] }
      ], { query: 'مسكن' });
      assertEq(out.length, 1);
      assertEq(out[0].brandName, 'Aspirin');
    });

    test('matchMentionedRecords: whole words, prefixes, one-letter typos; no random substrings', () => {
      const items = [{ brandName: 'Antodine' }, { brandName: 'Cataflam' }, { brandName: 'Lantus SoloStar' }, { brandName: 'Daflon' }];
      const names = (q) => matchMentionedRecords(q, items).map((i) => i.brandName);
      assertEq(names('اشرح لي anto').join(), 'Antodine');
      assertEq(names('what is Cataflam?').join(), 'Cataflam');
      assertEq(names('Catafalm side effects').join(), 'Cataflam');
      assertEq(names('Lantus SoloStar dose').join(), 'Lantus SoloStar');
      assertEq(names('ant').length, 1);              // prefix "ant" -> Antodine only (not Lantus: not a prefix)
      assertEq(names('flam').length, 0);             // mid-word fragments are ignored
    });

    test('editDistance counts an adjacent transposition as one edit', () => {
      assertEq(editDistance('Cataflam', 'Catafalm'), 1);
      assertEq(editDistance('abc', 'abd'), 1);
      assertEq(editDistance('kitten', 'sitting'), 3);
      assertEq(editDistance('', 'abc'), 3);
    });

    test('drug_class, brand_to_indication, and active_ingredient attach imageId alongside brandName', () => {
      const items = [
        { id: '1', brandId: 'b1', brandName: 'Panadol', activeIngredient: 'Paracetamol', drugClassLabel: 'Analgesic', indicationLabel: 'Pain', imageId: 'img-panadol', category: 'drug', refrigerated: false },
        { id: '2', brandId: 'b2', brandName: 'Augmentin', activeIngredient: 'Amoxicillin + Clavulanate', drugClassLabel: 'Antibiotic', indicationLabel: 'Infection', category: 'drug', refrigerated: false },
        { id: '3', brandId: 'b3', brandName: 'Antodine', activeIngredient: 'Famotidine', drugClassLabel: 'H2 Blocker', indicationLabel: 'Ulcer', imageId: 'img-antodine', category: 'drug', refrigerated: false }
      ];
      for (const mode of ['active_ingredient', 'drug_class', 'brand_to_indication']) {
        const batch = generateQuizBatch(items, { mode, batchSize: 10 });
        assertEq(batch.questions.length, 3);
        const panadolQ = batch.questions.find((q) => q.brandName === 'Panadol');
        const augQ = batch.questions.find((q) => q.brandName === 'Augmentin');
        assertEq(panadolQ.imageId, 'img-panadol');
        assertEq(Boolean(panadolQ.imageOnly), false);
        assertEq(augQ.imageId, undefined);
      }
    });

    test('image mode asks for activeIngredient or indication (never brandName) and uses scoped distractors', () => {
      const items = [
        { id: '1', brandId: 'b1', brandName: 'Panadol', activeIngredient: 'Paracetamol', indicationLabel: 'Pain and fever', imageId: 'img-1', category: 'drug', refrigerated: false },
        { id: '2', brandId: 'b2', brandName: 'Augmentin', activeIngredient: 'Amoxicillin', indicationLabel: 'Bacterial infection', category: 'drug', refrigerated: false },
        { id: '3', brandId: 'b3', brandName: 'IncompleteBox', imageId: 'img-3', category: 'drug', refrigerated: false }
      ];
      const batch = generateQuizBatch(items, { mode: 'image', batchSize: 10 });
      assertEq(batch.questions.length, 1); // Only Panadol has image + ingredient/indication; distractors come from Augmentin
      const q = batch.questions[0];
      assertEq(q.imageOnly, true);
      assertEq(q.imageId, 'img-1');
      assertEq(q.answer === 'Panadol', false);
      assertEq(q.options.includes('Panadol'), false);
      assertEq(q.answer === 'Paracetamol' || q.answer === 'Pain and fever', true);
    });

    test('lasa, audio, and indication_to_brand never leak package imageId', () => {
      const items = [
        { id: '1', brandId: 'b1', brandName: 'Lamictal', activeIngredient: 'Lamotrigine', indicationLabel: 'Epilepsy', imageId: 'img-1', category: 'drug', refrigerated: false },
        { id: '2', brandId: 'b2', brandName: 'Lamisil', activeIngredient: 'Terbinafine', indicationLabel: 'Fungal infection', imageId: 'img-2', category: 'drug', refrigerated: false }
      ];
      for (const mode of ['lasa', 'audio', 'indication_to_brand']) {
        const batch = generateQuizBatch(items, { mode, batchSize: 10 });
        for (const q of batch.questions) {
          assertEq(q.imageId, undefined);
        }
      }
    });

    test('forceComplete marks multi-component / strengthless variants 100% complete', () => {
      assertEq(getMissingFields({ refrigerated: false, forceComplete: true }).length, 0);
      assertEq(getMissingFields({ refrigerated: false, forceComplete: false }).length > 0, true);
    });

    test('BROAD_CATEGORIES defines 12 groups and resolveBroadCategory infers groups accurately', () => {
      assertEq(BROAD_CATEGORIES.length, 12);
      assertEq(resolveBroadCategory({ drugClassLabel: 'Antibiotic (Lincosamides)' }), 'Antibiotics & Anti-infectives');
      assertEq(resolveBroadCategory({ drugClassLabel: 'H2 Receptor Antagonist' }), 'GIT');
      assertEq(resolveBroadCategory({ dosageForm: 'Eye Drops', drugClassLabel: 'Lubricant' }), 'Eye, Ear & Nasal Drops');
      assertEq(resolveBroadCategory({ drugClassLabel: 'NSAIDs' }), 'Analgesics, NSAIDs & Musculoskeletal');
      assertEq(resolveBroadCategory({ drugClassLabel: 'Long-acting Insulin' }), 'Endocrine & Diabetes');
    });

    test('distractors pull from completely different drug families instead of clustering in one family', () => {
      const items = [
        { id: '1', brandId: 'b1', brandName: 'Zithromax', drugClassLabel: 'Antibiotic (Macrolides)', broadCategory: 'Antibiotics & Anti-infectives', indicationLabel: 'Respiratory macrolide infection', category: 'drug' },
        { id: '2', brandId: 'b2', brandName: 'Klacid', drugClassLabel: 'Antibiotic (Macrolides - Clarithromycin)', broadCategory: 'Antibiotics & Anti-infectives', indicationLabel: 'H. pylori macrolide therapy', category: 'drug' },
        { id: '3', brandId: 'b3', brandName: 'Rovamycin', drugClassLabel: 'Antibiotic (Macrolides - Spiramycin)', broadCategory: 'Antibiotics & Anti-infectives', indicationLabel: 'Toxoplasmosis macrolide', category: 'drug' },
        { id: '4', brandId: 'b4', brandName: 'Antodine', drugClassLabel: 'H2 Receptor Antagonist', broadCategory: 'GIT', indicationLabel: 'Peptic ulcer and GERD', category: 'drug' },
        { id: '5', brandId: 'b5', brandName: 'Concor', drugClassLabel: 'Cardioselective Beta-Blocker', broadCategory: 'Cardiovascular & Blood', indicationLabel: 'Hypertension and angina', category: 'drug' },
        { id: '6', brandId: 'b6', brandName: 'Cipralex', drugClassLabel: 'Antidepressant (SSRI)', broadCategory: 'CNS & Psychiatry', indicationLabel: 'Major depressive disorder', category: 'drug' }
      ];
      const clsBatch = generateQuizBatch(items, { mode: 'drug_class', batchSize: 10 });
      const zithroQ = clsBatch.questions.find((q) => q.brandName === 'Zithromax');
      const macrolideChoices = zithroQ.options.filter((o) => o.includes('Macrolides'));
      assertEq(macrolideChoices.length, 1); // ONLY the correct answer is a Macrolide; all 3 distractors come from GIT/CV/CNS!
    });

    test('LASA auto-pairs shared-prefix/stem brands and works even when filtered by broadCategory', () => {
      const items = [
        { id: '1', brandId: 'b1', brandName: 'Concor 5mg', activeIngredient: 'Bisoprolol', broadCategory: 'Cardiovascular & Blood', category: 'drug' },
        { id: '2', brandId: 'b2', brandName: 'Controloc 40mg', activeIngredient: 'Pantoprazole', broadCategory: 'GIT', category: 'drug' }
      ];
      const elig = checkEligibility(items, 'lasa', { category: 'drug', classFilter: 'Cardiovascular & Blood' });
      assertEq(elig.eligible.length, 1);
      const batch = generateQuizBatch(items, { mode: 'lasa', category: 'drug', classFilter: 'Cardiovascular & Blood' });
      assertEq(batch.questions.length, 1);
      assertEq(batch.questions[0].options.length, 2);
    });

    test('matchAnyBrandRecall accepts a single brand with fuzzy typo tolerance and lists sibling brands', () => {
      const allBrands = ['Actifast', 'Cataflam', 'Brufen', 'Augmentin'];
      const r = matchAnyBrandRecall('Catafalm', ['Actifast', 'Cataflam', 'Brufen'], allBrands);
      assertEq(r.correct, true);
      assertEq(r.status, 'almost');
      assertEq(r.matchedBrand, 'Cataflam');
      assertEq(r.otherBrands.join(','), 'Actifast,Brufen');
      assertEq(matchAnyBrandRecall('Augmentin', ['Actifast', 'Cataflam'], allBrands).correct, false);
    });
}
