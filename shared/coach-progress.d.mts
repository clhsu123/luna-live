export type Category = 'particle' | 'tense' | 'ending' | 'honorific' | 'spacing' | 'vocabulary' | 'other';
export const labels: Record<Category, string>;
export type Check = { id: string; categories: Category[] };
export function normalizeChecks(input: unknown): Check[];
export function summarize(checks: Check[]): { weaknesses: { category: Category; count: number }[]; clean: number };
