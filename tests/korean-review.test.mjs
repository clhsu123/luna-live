import test from 'node:test';
import assert from 'node:assert/strict';
import { Rating, State } from 'ts-fsrs';
import { gradeWord, previewGrades, restoreVocabulary, reviewPlan } from '../shared/korean-review.mjs';

const now = Date.parse('2026-09-10T12:00:00Z');
const legacy = { ko: '학생', zh: '學生', hanja: '學生', context: '저는 학생이에요.', added: '2026-08-01T12:00:00Z', ok: 6, bad: 3 };
const [word] = restoreVocabulary([legacy]);
const roundTrip = words => restoreVocabulary(JSON.parse(JSON.stringify(words)));

test('legacy vocabulary preserves quiz counts and context without fabricating reviews', () => {
  const [restored] = roundTrip([legacy]);
  assert.deepEqual(restored, { ...legacy, hard: 0, card: undefined });
  const plan = reviewPlan([restored], now);
  assert.deepEqual(plan.fresh, [restored]);
  assert.deepEqual(plan.weak, [restored]);
  assert.equal(plan.due.length, 0);
  assert.equal(plan.next, null);
});

test('FSRS previews all four intervals and updates each word only once per due time', () => {
  const grades = [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy];
  const preview = previewGrades(word, now);
  let lastDue = now;
  for (const grade of grades) {
    const rated = gradeWord(word, grade, now);
    assert.deepEqual(rated.card, preview[grade].card);
    assert.ok(rated.card.due > lastDue);
    assert.ok(rated.card.stability > 0);
    assert.equal(rated.card.reps, 1);
    assert.equal(rated.bad, legacy.bad + Number(grade === Rating.Again));
    assert.equal(rated.ok, legacy.ok + Number(grade !== Rating.Again));
    assert.equal(rated.hard, Number(grade === Rating.Hard));
    assert.equal(gradeWord(rated, grade, now + 1), rated);
    lastDue = +rated.card.due;
  }
  assert.equal(word.card, undefined);
});

test('due order, next reminder and lapse history survive JSON reloads', () => {
  const first = gradeWord(word, Rating.Again, now);
  const second = gradeWord({ ...word, ko: '내일' }, Rating.Hard, now);
  const third = gradeWord({ ...word, ko: '어제' }, Rating.Easy, now);
  const cards = roundTrip([third, second, first]);
  assert.deepEqual(cards, [third, second, first]);
  const early = reviewPlan(cards, +first.card.due - 1);
  assert.equal(early.due.length, 0);
  assert.deepEqual(early.next, first.card.due);
  const ready = reviewPlan(cards, +second.card.due);
  assert.deepEqual(ready.due, [first, second]);
  assert.deepEqual(ready.next, third.card.due);
  const forgotten = gradeWord(cards[0], Rating.Again, +third.card.due);
  assert.equal(forgotten.card.state, State.Relearning);
  assert.equal(forgotten.card.lapses, 1);
  assert.equal(forgotten.card.reps, 2);
  assert.ok(forgotten.card.stability < third.card.stability);
  assert.deepEqual(roundTrip([forgotten]), [forgotten]);
});

test('weak vocabulary combines prior misses, lapses and hard grades without changing browse order', () => {
  const hard = gradeWord({ ...word, ko: '오늘', bad: 0 }, Rating.Hard, now);
  const easy = gradeWord({ ...word, ko: '내일', bad: 2 }, Rating.Easy, now);
  const lapse = gradeWord(easy, Rating.Again, +easy.card.due);
  const known = { ...word, ko: '학교', bad: 0 };
  const words = [known, hard, word, lapse];
  const plan = reviewPlan(words, now);
  assert.deepEqual(plan.weak, [lapse, word, hard]);
  assert.deepEqual(plan.fresh, [word, known]);
  assert.deepEqual(words, [known, hard, word, lapse]);
});

test('malformed schedules reset independently and invalid, duplicate or excessive words are ignored', () => {
  const good = gradeWord(word, Rating.Easy, now);
  const stored = JSON.parse(JSON.stringify(good.card));
  for (const change of [{ due: 'not a date' }, { state: 7 }, { stability: -2 }, { difficulty: null }, { reps: '1' }]) {
    const result = roundTrip([null, { ...good, card: { ...stored, ...change } }, good, { ...good, ko: '학교' }]);
    assert.equal(result.length, 2);
    assert.deepEqual(result[0], { ...good, card: undefined });
    assert.deepEqual(result[1].card, good.card);
  }
  assert.deepEqual(restoreVocabulary({}), []);
  assert.deepEqual(restoreVocabulary([{ ko: ' ', zh: '' }, { ko: '학생', zh: {} }]), []);
  const words = Array.from({ length: 505 }, (_, i) => ({ ...word, ko: String.fromCharCode(0xac00 + i) }));
  assert.equal(restoreVocabulary(words).length, 500);
});

test('optional word insights are preserved only for valid text and known Hanja', () => {
  const insights = { grammar: '學生這個名詞加上이에요。', hanjaMeaning: '學為學習，生指學生。' };
  assert.deepEqual(roundTrip([{ ...word, ...insights }])[0], { ...word, ...insights });
  assert.deepEqual(roundTrip([{ ...word, grammar: {}, hanjaMeaning: '字'.repeat(301) }])[0], word);
  assert.equal(roundTrip([{ ...word, hanja: '', ...insights }])[0].hanjaMeaning, undefined);
});
