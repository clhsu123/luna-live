import { useSyncExternalStore } from 'react';
import type { Grade } from 'ts-fsrs';
import { gradeWord, restoreVocabulary, validWord, type VocabWord } from '../shared/korean-review.mjs';

export type { VocabWord };

const KEY = 'luna.korean-vocabulary.v1';
function read(): VocabWord[] | undefined {
  try { return restoreVocabulary(JSON.parse(localStorage.getItem(KEY) || '[]')); }
  catch { return undefined; }
}
let current = read() ?? [];
let failed = false;
const listeners = new Set<() => void>();
function notify() { listeners.forEach(fn => fn()); }
window.addEventListener('storage', e => {
  if (!failed && (e.key === KEY || e.key === null)) {
    current = read() ?? current;
    notify();
  }
});

// A storage event from another tab may still be queued. Read before editing,
// but keep unsaved changes in memory if the previous write failed.
function update(edit: (words: VocabWord[]) => VocabWord[] | undefined) {
  const latest = failed ? current : read() ?? current;
  const next = edit(latest);
  current = next ?? latest;
  if (next) {
    try { localStorage.setItem(KEY, JSON.stringify(next)); failed = false; } catch { failed = true; }
  }
  notify();
  return Boolean(next);
}

export function useVocabulary() { return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, () => current); }
export function vocabularyStorageFailed() { return failed; }
export function saveWord(word: Pick<VocabWord, 'ko' | 'zh' | 'hanja' | 'context' | 'grammar' | 'hanjaMeaning'>) {
  if (!validWord(word)) return false;
  return update(words => {
    if (words.some(v => v.ko === word.ko)) return;
    return [{ ...word, added: new Date().toISOString(), ok: 0, bad: 0, hard: 0 }, ...words].slice(0, 500);
  });
}
export function removeWord(ko: string) { update(words => words.filter(v => v.ko !== ko)); }
export function reviewWord(ko: string, correct: boolean) {
  update(words => words.map(v => v.ko === ko ? { ...v, ok: v.ok + Number(correct), bad: v.bad + Number(!correct) } : v));
}

export function rateWord(word: VocabWord, grade: Grade) {
  update(words => {
    const latest = words.find(v => v.ko === word.ko);
    if (!latest || latest.added !== word.added || JSON.stringify(latest.card) !== JSON.stringify(word.card)) return;
    const graded = gradeWord(latest, grade, Date.now());
    if (graded !== latest) return words.map(v => v === latest ? graded : v);
  });
}
