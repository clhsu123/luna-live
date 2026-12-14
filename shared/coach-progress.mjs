export const labels = {
  particle: '助詞', tense: '時態', ending: '語尾', honorific: '敬語',
  spacing: '分寫與空格', vocabulary: '選詞', other: '其他用法',
};

// Count affected turns, not the number of edits. Analyzing a message a second
// time replaces its assessment. Never persist a transcript or suggestion here.
export function normalizeChecks(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const checks = [];
  for (const row of input) {
    if (!row || typeof row.id !== 'string' || !row.id || row.id.length > 160 ||
        seen.has(row.id) || !Array.isArray(row.categories) ||
        !row.categories.every(key => typeof key === 'string' && Object.hasOwn(labels, key))) continue;
    seen.add(row.id);
    checks.push({id: row.id, categories: [...new Set(row.categories)]});
    if (checks.length === 100) break;
  }
  return checks;
}

export function summarize(checks) {
  const weaknesses = Object.keys(labels).map(category => ({
    category, count: checks.filter(row => row.categories.includes(category)).length,
  })).filter(item => item.count).sort((a,b) => b.count - a.count);
  return { weaknesses, clean: checks.filter(row => !row.categories.length).length };
}
