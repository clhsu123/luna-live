import { GraduationCap, Sparkles } from 'lucide-react';
import { labels, summarize, type Category, type Check } from '../shared/coach-progress.mjs';
import { isKoreanSentence, koreanSentences } from '../shared/korean-sentences.mjs';
import { KoreanText } from './KoreanText';
import { SentenceActions, type Practice } from './SentencePractice';
import type { Analysis } from './useKoreanCoach';
import './coach.css';

type Content = { id: string; text: string; practice: Practice };
type Translation = { text: string; items: string[] | null; loading: boolean };

export function KoreanLines({ id, text, practice, translation, translate }: Content & {
  translate?: boolean; translation?: Translation;
}) {
  if (!isKoreanSentence(text)) return <p>{text}</p>;
  let index = 0;
  return <div className="dh-korean-lines">{koreanSentences(text).map((line, i) => {
    if (!isKoreanSentence(line)) return <p key={i}>{line}</p>;
    const zh = translation?.text === text && !translation.loading
      ? translation.items?.[index] || '翻譯暫時無法載入' : '翻譯中…';
    index++;
    return <div className="dh-korean-line" key={i}>
      <p><KoreanText text={line} /></p>
      {translate && <p className="dh-korean-translation" lang="zh-Hant">{zh}</p>}
      <SentenceActions id={`${id}-${i}`} text={line} practice={practice} />
    </div>;
  })}</div>;
}

export function CoachSwitch({ automatic, toggle }: { automatic: boolean; toggle: () => void }) {
  return <div className="kc-settings">
    <div><span><GraduationCap size={18} />Korean Coach 2.0</span>
      <button type="button" role="switch" aria-checked={automatic} aria-label="自動糾錯" onClick={toggle}>
        自動糾錯<i />
      </button>
    </div>
    <small>{automatic ? '新訊息含韓文時，將整則文字或語音逐字稿送交 AI 分析。' : '已關閉自動分析，可在韓文訊息下方手動糾錯。'}</small>
  </div>;
}

export function Correction({ id, text, practice, result, onAnalyze }: Content & {
  result?: Analysis; onAnalyze: () => void;
}) {
  if (!result || result.text !== text || result.error) return <div className="kc-manual">
    {result?.error && <span role="status">{result.error}</span>}
    <button type="button" onClick={onAnalyze}><Sparkles size={14} />{result?.error ? '重新分析' : 'AI 糾錯'}</button>
  </div>;
  const data = result.feedback;
  if (!data) return <small className="kc-note" role="status">正在分析韓語用法…</small>;
  const changed = data.issues.length > 0;
  return <details className="kc-feedback" open={changed}>
    <summary>{changed ? `AI 糾錯 · ${data.issues.length} 處` : '未發現錯誤'}<span>口語與敬語建議</span></summary>
    {changed && <>
      <h3>建議修正</h3>
      <KoreanLines id={id + '-corrected'} text={data.corrected} practice={practice} />
      {data.issues.map(({ category, before, after, reason }, i) => <div className="kc-edit" key={i}>
        <span>{labels[category]}</span> <del lang="ko">{before}</del> → <ins lang="ko">{after}</ins>
        <p>{reason}</p>
      </div>)}
    </>}
    <p className="kc-tip">{data.explanation}</p>
    <h3>自然口語</h3>
    <KoreanLines id={id + '-natural'} text={data.natural} practice={practice} />
    <h3>商務敬語</h3>
    <KoreanLines id={id + '-business'} text={data.business} practice={practice} />
    <small>AI 建議僅供參考，語音辨識結果可能有誤。</small>
  </details>;
}

const tips: Record<Category, string> = {
  particle: '先找動作和受詞，再選助詞。試著分辨「회사에 가요」去公司與「회사에서 일해요」在公司工作。',
  tense: '先說出時間，再改變動詞時態。試著把「오늘 만나요」改成「어제 만났어요」。',
  ending: '把同一句話改成陳述與邀請。「만나요」表示見面，「만날까요?」用來徵詢意見。',
  honorific: '對客戶確認時間時，試著把「시간 괜찮아요?」改為「시간 괜찮으세요?」。',
  spacing: '助詞接在名詞後，依存名詞通常分開寫。試著朗讀「회의에 참석할 수 있어요」。',
  vocabulary: '用完整搭配記憶單字，例如「일정을 조율하다」協調行程，再替換主詞造句。',
  other: '挑一則修正過的訊息，先口頭重說，再比較原句和建議修正。',
};

export function Weaknesses({ progress, reset, storageError }: {
  progress: Check[]; reset: () => void; storageError: boolean;
}) {
  const { clean, weaknesses } = summarize(progress);
  return <section className="kc-progress" aria-label="個人弱點追蹤">
    <h3>韓語用法</h3>
    <p className="kc-note">依本瀏覽器最近 100 則 AI 分析統計。同一則訊息的同類錯誤只計一次，語氣偏好不列入錯誤。</p>
    {storageError && <p role="alert">無法儲存進度，重新整理後可能遺失本次統計。</p>}
    {progress.length ? <>
      <p>已分析 {progress.length} 則 · 未發現錯誤 {clean} 則</p>
      {weaknesses.length ? <>
        <p className="kc-tip">優先練習{labels[weaknesses[0].category]}。{tips[weaknesses[0].category]}</p>
        {weaknesses.map(({ category, count }) => <div key={category} className="kc-stat">
          <span>{labels[category]}</span>
          <meter min="0" max={progress.length} value={count} aria-label={labels[category]} />
          <span>{count} 則</span>
        </div>)}
      </> : <p>目前的分析紀錄沒有需要修正的地方。</p>}
      <button type="button" onClick={() => {
        if (window.confirm('清除本瀏覽器的韓語糾錯統計？對話、單字與複習進度會保留。')) reset();
      }}>清除糾錯統計</button>
    </> : <p>在任一模式用韓語對話，或在舊訊息下方點「AI 糾錯」，即可開始追蹤。</p>}
  </section>;
}
