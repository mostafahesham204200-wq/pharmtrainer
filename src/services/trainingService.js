// @ts-check
import { getAll, getOne, putOne, runAtomicBatch } from '../data/db.js';
import { generateId } from '../domain/normalize.js';
import { createCard, reviewCard, rateAnswer } from '../domain/scheduler.js';
import { generateQuizBatch } from '../domain/quiz.js';
import { getEnrichedLibrary } from './databaseService.js';

export async function startTrainingBatch(opts) {
  const [{ items }, cards] = await Promise.all([getEnrichedLibrary(), getAll('cards')]);
  const batch = generateQuizBatch(items, { ...opts, cards, now: Date.now() });
  if (batch.questions.length === 0) return { ok: false, batch };

  const session = {
    id: generateId(),
    mode: opts.mode,
    category: opts.category || 'drug',
    classFilter: opts.classFilter || '',
    hardMode: Boolean(opts.hardMode),
    examMode: Boolean(opts.examMode),
    questions: batch.questions,
    index: 0,
    results: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    status: 'active'
  };
  await putOne('sessions', session);
  return { ok: true, session, batch };
}

export async function getActiveSession() {
  const sessions = await getAll('sessions');
  return sessions.find((s) => s.status === 'active') || null;
}

export async function abandonSession(session) {
  await putOne('sessions', { ...session, status: 'completed', updatedAt: Date.now() });
}

/**
 * Record an attempt immediately and update SM-2 card atomically (crash-safe).
 */
export async function recordAttempt(session, question, evalResult, responseMs) {
  const now = Date.now();
  const cardId = `${question.brandId}:${question.facet}`;
  const existingCard = (await getOne('cards', cardId)) || createCard(question.brandId, question.facet, now);

  const rating = rateAnswer(question, evalResult, responseMs);
  const nextCard = reviewCard(existingCard, rating, now);

  const attempt = {
    id: generateId(),
    sessionId: session.id,
    brandId: question.brandId,
    brandNameSnapshot: question.brandName,
    facet: question.facet,
    mode: question.mode,
    correct: Boolean(evalResult.correct),
    ...(evalResult.partialScore !== undefined ? { partialScore: evalResult.partialScore } : {}),
    responseMs,
    answerGiven: evalResult.answerGiven || '',
    ts: now
  };

  const nextResults = [...session.results, {
    questionId: question.id,
    variantId: question.variantId,
    brandId: question.brandId,
    brandName: question.brandName,
    prompt: question.prompt,
    subject: question.subject || question.indicationLabel || '',
    correct: Boolean(evalResult.correct),
    answer: evalResult.matchedBrand || question.answer,
    given: evalResult.answerGiven || '',
    ...(evalResult.otherBrands?.length ? { otherBrands: evalResult.otherBrands } : {})
  }];

  const nextIndex = session.index + 1;
  const isDone = nextIndex >= session.questions.length;
  const updatedSession = {
    ...session,
    index: nextIndex,
    results: nextResults,
    status: isDone ? 'completed' : 'active',
    updatedAt: now
  };

  await runAtomicBatch(['attempts', 'cards', 'sessions'], [
    { store: 'attempts', op: 'put', value: attempt },
    { store: 'cards', op: 'put', value: nextCard },
    { store: 'sessions', op: 'put', value: updatedSession }
  ]);

  return { updatedSession, attempt };
}

export async function getImageObjectUrl(imageId) {
  if (!imageId) return null;
  const found = await getOne('images', imageId);
  if (!found || !found.displayBlob) return null;
  return URL.createObjectURL(found.displayBlob);
}
