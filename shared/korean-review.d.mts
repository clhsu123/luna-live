import type { Card, Grade, IPreview } from 'ts-fsrs';

export type VocabWord = {
  ko: string; zh: string; hanja: string; context: string; added: string;
  grammar?: string; hanjaMeaning?: string;
  ok: number; bad: number; hard: number; card?: Card;
};
export function validWord(value: unknown): boolean;
export function restoreVocabulary(data: unknown): VocabWord[];
export function reviewPlan(words: VocabWord[], now: number): {
  due: VocabWord[]; fresh: VocabWord[]; next: Date | null; weak: VocabWord[];
};
export function previewGrades(word: VocabWord, now: number): IPreview;
export function gradeWord(word: VocabWord, grade: Grade, now: number): VocabWord;
