import { useEffect, useState } from 'react';
import { Rating } from 'ts-fsrs';
import { previewGrades, reviewPlan } from '../shared/korean-review.mjs';
import { rateWord, useVocabulary, type VocabWord } from './vocabulary';
import './review.css';

const grades = [
  [Rating.Again, '忘記了'], [Rating.Hard, '有點難'],
  [Rating.Good, '記得'], [Rating.Easy, '很簡單'],
] as const;

function intervalLabel(ms: number) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} 分鐘後`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} 小時後`;
  return `${Math.round(minutes / 1440)} 天後`;
}

export function SmartReview() {
  const words = useVocabulary();
  const [now, setNow] = useState(Date.now);
  const [revealed, setRevealed] = useState<{ word: VocabWord; at: number } | null>(null);
  const { due, fresh, next, weak } = reviewPlan(words, now);
  const active = due[0] ?? fresh[0];
  const preview = active && revealed?.word === active ? previewGrades(active, revealed.at) : null;

  // Wake up for the next card without changing a question mid-answer.
  useEffect(() => {
    if (active || !next) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(next.getTime() - Date.now(), 86400000));
    return () => window.clearTimeout(timer);
  }, [active, next, now]);

  if (!words.length) return <p>在對話中收藏韓文單字，就能開始智慧複習。</p>;

  return <div className="dh-review">
    <section className="dh-review-main" aria-label="FSRS 智慧複習">
      <header>
        <h3>FSRS 智慧複習</h3>
        <span>到期 {due.length} · 新單字 {fresh.length} · 已排程 {words.length - due.length - fresh.length}</span>
      </header>
      <div className="dh-review-card" aria-live="polite">
        {active ? <>
          <small>{active.card ? '到期複習' : '新單字'} · 試著說出中文意思</small>
          <strong lang="ko">{active.ko}</strong>
          {preview ? <>
            <p>{active.zh}{active.hanja && active.hanja !== active.zh && ` · 漢字 ${active.hanja}`}</p>
            {active.context && <q lang="ko">{active.context}</q>}
            <small>依記憶程度安排下次複習。</small>
            <div className="dh-review-grades">
              {grades.map(([grade, label]) => {
                const { card, log } = preview[grade];
                const interval = intervalLabel(card.due.getTime() - log.review.getTime());
                return <button key={grade} type="button" aria-label={label} aria-description={interval} onClick={() => {
                  rateWord(active, grade);
                  setRevealed(null);
                  setNow(Date.now());
                }}>
                  {label}<small>{interval}</small>
                </button>;
              })}
            </div>
          </> : <button type="button" className="dh-review-reveal" onClick={() => setRevealed({ word: active, at: Date.now() })}>顯示答案</button>}
        </> : <>
          <h3>本次複習完成</h3>
          {next && <span>下次複習 <time dateTime={next.toISOString()}>{next.toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' })}</time></span>}
        </>}
      </div>
    </section>
    <section className="dh-review-weak" aria-label="易忘單字">
      <h3>易忘單字</h3>
      {weak.length ? <>
        <small>依測驗與複習的忘記次數排序，最多列出 5 個。</small>
        <ol>{weak.slice(0, 5).map(word => <li key={word.ko}>
          <b lang="ko">{word.ko}</b>
          <small>忘記 {word.bad} 次 · 有點難 {word.hard} 次</small>
        </li>)}</ol>
      </> : <p>在測驗或複習時選擇「再複習」、「忘記了」或「有點難」的單字會出現在這裡。</p>}
    </section>
  </div>;
}
