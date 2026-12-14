import { useEffect, useRef, useState } from 'react';
import { isKoreanSentence } from '../shared/korean-sentences.mjs';
import { normalizeChecks, type Category, type Check } from '../shared/coach-progress.mjs';
import type { MemoryEntry } from '../shared/memory.mjs';

export type Mode = 'companion' | 'korean' | 'business';
export type Feedback = {
  corrected: string; natural: string; business: string; explanation: string;
  issues: { category: Category; before: string; after: string; reason: string }[];
};
export type Analysis = { text: string; feedback?: Feedback; error?: string };

const progressKey = 'luna.korean-coach.checks.v1';
const preferenceKey = 'luna.korean-coach.auto.v1';
function readChecks(fallback: Check[] = []) {
  try { return normalizeChecks(JSON.parse(localStorage.getItem(progressKey) || '[]')); }
  catch { return fallback; }
}

export function useKoreanCoach(entries: MemoryEntry[], mode: Mode) {
  const [automatic, setAutomatic] = useState(() => {
    try { return localStorage.getItem(preferenceKey) !== 'off'; } catch { return true; }
  });
  // The socket handlers live for the full session, including preference changes.
  const enabled = useRef(automatic);
  const [results, setResults] = useState(new Map<string, Analysis>());
  const handled = useRef(new Map<string, { text: string; controller: AbortController }>());
  const [progress, setProgress] = useState(readChecks);
  const [storageError, setStorageError] = useState(false);
  const checks = useRef(progress);
  const resetVersion = useRef(0);
  const unsaved = useRef(false);

  function saveChecks(next: Check[]) {
    checks.current = next;
    setProgress(next);
    try { localStorage.setItem(progressKey, JSON.stringify(next)); unsaved.current = false; }
    catch { unsaved.current = true; }
    setStorageError(unsaved.current);
  }

  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if ((e.key === progressKey || e.key === null) && !unsaved.current) {
        if (e.newValue === null || e.newValue === '[]') resetVersion.current++;
        checks.current = readChecks();
        setProgress(checks.current);
      }
      if (e.key === preferenceKey || e.key === null) {
        enabled.current = e.newValue !== 'off';
        setAutomatic(enabled.current);
      }
    };
    window.addEventListener('storage', sync);
    const requests = handled.current;
    return () => {
      window.removeEventListener('storage', sync);
      for (const item of requests.values()) item.controller.abort();
      requests.clear();
    };
  }, []);

  // Forget feedback when its source is cleared, replaced or evicted.
  useEffect(() => {
    const retained = new Map(entries.filter(e => e.role === 'user').map(e => [e.id, e.text]));
    const removed: string[] = [];
    for (const [id, item] of handled.current) {
      if (retained.get(id) === item.text) continue;
      item.controller.abort();
      handled.current.delete(id);
      removed.push(id);
    }
    if (removed.length) setResults(previous => {
      const next = new Map(previous);
      for (const id of removed) next.delete(id);
      return next;
    });
  }, [entries]);

  function toggle() {
    enabled.current = !enabled.current;
    setAutomatic(enabled.current);
    try { localStorage.setItem(preferenceKey, enabled.current ? 'on' : 'off'); }
    catch { /* Still apply the preference during this visit. */ }
  }

  async function analyze(id: string, text: string, manual = false) {
    if ((!manual && !enabled.current) || !id || !isKoreanSentence(text)) return;
    const existing = handled.current.get(id);
    if (!manual && existing?.text === text) return;
    existing?.controller.abort();
    const started = resetVersion.current;
    const controller = new AbortController();
    handled.current.set(id, { text, controller });
    const update = (analysis: Analysis) => setResults(prev => new Map(prev).set(id, analysis));
    update({ text });
    const timeout = window.setTimeout(() => controller.abort('timeout'), 25_000 + 25 * text.length);
    try {
      const response = await fetch('/api/korean/coach', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, mode }), signal: controller.signal,
      });
      if (!response.ok) throw Error(String(response.status));
      const feedback: Feedback = await response.json();
      if (controller.signal.aborted) return;
      const categories = feedback.issues.map(issue => issue.category);
      // A reset during a request should not bring old weaknesses back.
      if (started === resetVersion.current) {
        const latest = unsaved.current ? checks.current : readChecks(checks.current);
        saveChecks(normalizeChecks([{id, categories}, ...latest]));
      }
      update({ text, feedback });
    } catch (error) {
      if (controller.signal.aborted && controller.signal.reason !== 'timeout') return;
      const limited = error instanceof Error && error.message === '429';
      update({ text, error: limited ? '糾錯次數已達上限，請稍後再試。' : '暫時無法分析這則訊息。' });
    } finally { window.clearTimeout(timeout); }
  }

  function reset() {
    resetVersion.current++;
    saveChecks([]);
  }
  return { automatic, toggle, analyze, results, progress, storageError, reset };
}
