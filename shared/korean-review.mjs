import { createEmptyCard, fsrs, Rating, S_MAX, S_MIN, State } from 'ts-fsrs';

const scheduler = fsrs({ enable_fuzz: false });
const isCount = n => Number.isSafeInteger(n) && n >= 0;
const count = n => isCount(n) ? n : 0;

// A missing or damaged schedule makes just this word new. Old quiz totals
// have no timestamps, so they cannot be replayed as historical FSRS grades.
function restoreCard(card) {
  if (!card || ![State.Learning, State.Review, State.Relearning].includes(card.state)) return;
  if (![card.reps, card.lapses, card.learning_steps, card.scheduled_days, card.elapsed_days].every(isCount)
    || !card.reps || card.lapses > card.reps || card.learning_steps > 1
    || !Number.isFinite(card.stability) || card.stability < S_MIN || card.stability > S_MAX
    || !Number.isFinite(card.difficulty) || card.difficulty < 1 || card.difficulty > 10) return;
  if (typeof card.due !== 'string' || typeof card.last_review !== 'string') return;
  const due = new Date(card.due);
  const last_review = new Date(card.last_review);
  if (!(due > last_review)) return;
  return { ...card, due, last_review };
}

export function validWord(word) {
  return typeof word?.ko === 'string' && /^[가-힣\s]{1,80}$/.test(word.ko) && /[가-힣]/.test(word.ko)
    && typeof word.zh === 'string' && word.zh.length <= 300;
}

export function restoreVocabulary(data) {
  if (!Array.isArray(data)) return [];
  const words = new Map();
  for (const word of data) {
    if (!validWord(word) || words.has(word.ko)) continue;
    const { ko, zh, grammar, hanjaMeaning } = word;
    const hanja = typeof word.hanja === 'string' ? word.hanja : '';
    words.set(ko, {
      ko, zh, hanja,
      ...(typeof grammar === 'string' && grammar.trim() && grammar.length <= 400 && { grammar }),
      ...(hanja && typeof hanjaMeaning === 'string' && hanjaMeaning.trim() && hanjaMeaning.length <= 300 && { hanjaMeaning }),
      context: typeof word.context === 'string' ? word.context : '',
      added: typeof word.added === 'string' ? word.added : '',
      ok: count(word.ok), bad: count(word.bad), hard: count(word.hard),
      card: restoreCard(word.card),
    });
    if (words.size === 500) break;
  }
  return [...words.values()];
}

export function reviewPlan(words, now) {
  const due = words.filter(word => word.card && word.card.due <= now)
    .sort((a, b) => a.card.due - b.card.due);
  const fresh = words.filter(word => !word.card).sort((a, b) => b.bad - a.bad);
  const next = words.reduce((earliest, { card }) =>
    card && card.due > now && (!earliest || card.due < earliest) ? card.due : earliest, null);
  const weak = words.filter(word => word.bad || word.hard)
    .sort((a, b) => b.bad - a.bad || (b.card?.lapses ?? 0) - (a.card?.lapses ?? 0) || b.hard - a.hard);
  return { due, fresh, next, weak };
}

export function previewGrades(word, now) {
  return scheduler.repeat(word.card ?? createEmptyCard(now), now);
}

export function gradeWord(word, grade, now) {
  if (word.card && word.card.due > now) return word;
  const { card } = scheduler.next(word.card ?? createEmptyCard(now), now, grade);
  return {
    ...word, card,
    ok: word.ok + Number(grade !== Rating.Again),
    bad: word.bad + Number(grade === Rating.Again),
    hard: word.hard + Number(grade === Rating.Hard),
  };
}
