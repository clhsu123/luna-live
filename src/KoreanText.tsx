import { memo, useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';
import { koreanWordParts } from '../shared/korean-words.mjs';
import { saveWord, useVocabulary, type VocabWord } from './vocabulary';
import './koreanText.css';

type Lookup = Pick<VocabWord, 'ko' | 'zh' | 'hanja'> & { grammar?: string; hanjaMeaning?: string };
const cache = new Map<string, Lookup>();

// Keep the popup adjacent to the word for pointer travel, even at the edges
// of the independently scrollable transcript.
function position(trigger: HTMLButtonElement) {
  const rect = trigger.getBoundingClientRect();
  const { clientHeight, clientWidth } = document.documentElement;
  const width = Math.min(320, clientWidth - 24);
  const left = Math.max(12, Math.min(clientWidth - width - 12, rect.left + (rect.width - width) / 2));
  const below = clientHeight - rect.bottom;
  return {
    trigger,
    style: {
      width, left, maxHeight: Math.max(below, rect.top) - 12,
      top: below >= rect.top ? rect.bottom : 'auto',
      bottom: below >= rect.top ? 'auto' : clientHeight - rect.top,
    },
  };
}

type Anchor = ReturnType<typeof position>;
let dismissActive: (() => void) | undefined;

function WordCard({ id, word, context, anchor, close }: {
  id: string; word: string; context: string; anchor: Anchor; close: (value: null) => void;
}) {
  const key = `${word}\n${context}`;
  const [data, setData] = useState(() => cache.get(key));
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [saveError, setSaveError] = useState(false);
  const saved = useVocabulary().some(v => v.ko === data?.ko);

  useEffect(() => {
    const wrapper = anchor.trigger.parentElement!;
    const dismiss = () => close(null);
    dismissActive?.();
    dismissActive = dismiss;
    function outside(e: Event) {
      if (!(e.target instanceof Node && wrapper.contains(e.target))) dismiss();
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      if (wrapper.contains(document.activeElement)) anchor.trigger.focus({ preventScroll: true });
      dismiss();
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('scroll', outside, true);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', dismiss);
    return () => {
      if (dismissActive === dismiss) dismissActive = undefined;
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', outside, true);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', dismiss);
    };
  }, [anchor, close]);

  useEffect(() => {
    if (data) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/korean/word', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ word, context }), signal: controller.signal,
        });
        if (!response.ok) {
          if (!controller.signal.aborted) setError(response.status === 429 ? '查詢次數已達上限，請稍後再試。' : '暫時無法查詢，請稍後再試。');
          return;
        }
        const result: Lookup = await response.json();
        if (controller.signal.aborted) return;
        if (cache.size >= 128) cache.delete(cache.keys().next().value!);
        cache.set(key, result);
        setData(result);
      } catch {
        if (!controller.signal.aborted) setError('暫時無法查詢，請稍後再試。');
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [key, context, word, data, attempt]);

  return <span id={id} className="dh-word-card" role="group" aria-label={`${word} 的翻譯`} style={anchor.style}>
    <span className="dh-word-heading">
      <strong lang="ko">{data?.ko ?? word}</strong>
      <button type="button" aria-label="關閉單字解析" onClick={() => { anchor.trigger.focus({ preventScroll: true }); close(null); }}><X size={16} /></button>
    </span>
    {error ? <>
      <span role="alert">{error}</span>
      <button type="button" onClick={() => { setError(''); setAttempt(n => n + 1); }}>重新查詢</button>
    </> : data ? <>
      <span>{data.zh}</span>
      {data.grammar && <span className="dh-word-detail"><span>文法</span>{data.grammar}</span>}
      {data.hanja && <span className="dh-word-detail"><span>漢字語</span>{data.hanja}{data.hanjaMeaning && <span>{data.hanjaMeaning}</span>}</span>}
      <small>AI 查字建議，請核對語境與漢字。</small>
      <button type="button" disabled={saved} onClick={() => {
        setSaveError(!saveWord({ ...data, context }));
      }}>{saved ? '已加入單字庫' : '加入單字庫'}</button>
      {saveError && !saved && <small role="alert">此詞條無法加入單字庫。</small>}
    </> : <span role="status">查詢中…</span>}
  </span>;
}

function Word({ word, context }: { word: string; context: string }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const id = useId();
  function show(trigger: HTMLButtonElement) {
    if (!anchor) setAnchor(position(trigger));
  }
  return <span className="dh-word-wrap"
    onPointerLeave={e => { if (e.pointerType === 'mouse' && !e.currentTarget.matches(':focus-within')) setAnchor(null); }}
    onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setAnchor(null); }}>
    <button type="button" className="dh-word" lang="ko" aria-label={`${word}，查詢單字`}
      aria-expanded={!!anchor} aria-controls={anchor ? id : undefined}
      onPointerMove={e => { if (e.pointerType === 'mouse' && !e.buttons) show(e.currentTarget); }}
      onFocus={e => show(e.currentTarget)} onClick={e => show(e.currentTarget)}>{word}</button>
    {anchor && <WordCard key={context} id={id} word={word} context={context} anchor={anchor} close={setAnchor} />}
  </span>;
}

// Audio and transcript updates should not re-segment every previous sentence.
export const KoreanText = memo(function KoreanText({ text }: { text: string }) {
  let offset = 0;
  return <>{koreanWordParts(text).map(part => {
    const start = offset;
    offset += part.text.length;
    if (!part.word || part.text.length > 80) return <span key={start}>{part.text}</span>;
    // Bound the request while including the selected occurrence in long messages.
    const from = Math.max(0, Math.min(start - 160, text.length - 400));
    return <Word key={start} word={part.text} context={text.slice(from, from + 400)} />;
  })}</>;
});
