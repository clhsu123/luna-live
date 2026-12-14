import { useState } from 'react';
import { removeWord, reviewWord, useVocabulary, vocabularyStorageFailed } from './vocabulary';
import { SmartReview } from './SmartReview';
import { Weaknesses } from './KoreanCoach';
import type { Check } from '../shared/coach-progress.mjs';

const tabs = [
  ['browse', '瀏覽單字'], ['test', '單字測驗'], ['review', '智慧複習'], ['weaknesses', '個人弱點'],
] as const;

export function VocabularySection({ progress, reset, storageError }: {
  progress: Check[]; reset: () => void; storageError: boolean;
}) {
  const words = useVocabulary();
  const [tab, setTab] = useState<typeof tabs[number][0]>('browse');
  const [filter, setFilter] = useState('');
  const [question, setQuestion] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const active = words.find(w => w.ko === question) || words[0];
  function next() {
    const candidates = words.filter(w => w.ko !== active?.ko);
    setQuestion((candidates[Math.floor(Math.random() * candidates.length)] || words[0])?.ko || null);
    setRevealed(false);
  }
  const filtered = words.filter(w => [w.ko, w.zh, w.hanja].some(x => x.includes(filter.trim())));
  return <section className="dh-vocab" aria-labelledby="dh-vocab-title">
    <h2 id="dh-vocab-title">韓文單字庫 <small>{words.length} 個單字</small></h2>
    <div className="dh-vocab-tabs" role="group" aria-label="單字庫功能">
      {tabs.map(([key, title]) => <button key={key} type="button" aria-pressed={tab === key}
        onClick={() => setTab(key)}>{title}</button>)}
    </div>
    {vocabularyStorageFailed() && <p role="alert">瀏覽器儲存失敗，重新整理後可能遺失新增的單字。</p>}
    {tab === 'weaknesses' ? <Weaknesses progress={progress} reset={reset} storageError={storageError} />
      : tab === 'review' ? <SmartReview /> : <>
        <p className="dh-vocab-note">在任一模式將游標移到韓文單字上，或點一下，查看文法、漢字語與詞義並收藏。單字與複習紀錄只保存在這個瀏覽器。</p>
        {!words.length ? <p>單字庫尚無單字。先從韓語對話中收藏一個吧。</p> : tab === 'browse' ? <>
          <input type="search" aria-label="搜尋單字" placeholder="搜尋韓文、中文或漢字"
            value={filter} onChange={e => setFilter(e.target.value)} />
          {!filtered.length && <p>沒有符合的單字。</p>}
          <ul>{filtered.map(w => <li key={w.ko}>
            <strong lang="ko">{w.ko}</strong><span>{w.zh}</span>
            {w.hanja && <span>漢字：{w.hanja}</span>}
            {w.hanjaMeaning && <small>{w.hanjaMeaning}</small>}
            {w.grammar && <small>{w.grammar}</small>}
            <small>答對 {w.ok} · 待複習 {w.bad}</small>
            <button type="button" onClick={() => removeWord(w.ko)} aria-label={`移除 ${w.ko}`}>移除</button>
          </li>)}</ul>
        </> : active && <div className="dh-vocab-quiz">
          <p>這個韓文單字是什麼意思？</p><strong lang="ko">{active.ko}</strong>
          {revealed ? <><p>{active.zh}{active.hanja ? ` · 漢字：${active.hanja}` : ''}</p>
            <div>
              <button type="button" onClick={() => { reviewWord(active.ko, true); next(); }}>答對了</button>
              <button type="button" onClick={() => { reviewWord(active.ko, false); next(); }}>再複習</button>
            </div></> : <button type="button" onClick={() => setRevealed(true)}>顯示答案</button>}
        </div>}
      </>}
  </section>;
}
