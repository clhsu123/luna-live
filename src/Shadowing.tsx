import { useEffect, useRef, useState } from 'react';
import { AudioLines, Headphones, Mic, Play, Square, Volume2, X } from 'lucide-react';
import { playClip } from './playClip';
import './shadowing.css';

type Props = {
  text: string;
  playModel: (rate: number) => Promise<boolean>;
  stopModel: () => void;
  onClose: () => void;
  canRecord: boolean;
};

const limit = 30;
type Action = 'idle' | 'model' | 'permission' | 'recording' | 'mine' | 'compareModel' | 'compareMine';

export function Shadowing({ text, playModel, stopModel, onClose, canRecord }: Props) {
  const [rate, setRate] = useState(0.75);
  const [action, setAction] = useState<Action>('idle');
  const [clip, setClip] = useState<Blob | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const current = useRef<AbortController | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const supported = typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder === 'function';

  function stop() {
    current.current?.abort();
    current.current = null;
    setAction('idle');
  }
  function begin(next: Action) {
    stop();
    setError('');
    setAction(next);
    current.current = new AbortController();
    return current.current.signal;
  }

  useEffect(() => {
    function hide() { stop(); setClip(null); }
    function visibility() { if (document.hidden) hide(); }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    return () => {
      current.current?.abort();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
    };
  }, []);
  useEffect(() => { stop(); setClip(null); setError(''); }, [text, canRecord]);

  async function play(source: 'model' | 'mine' | 'compareModel') {
    const signal = begin(source);
    try {
      if (source !== 'mine') {
        signal.addEventListener('abort', stopModel);
        const completed = await playModel(rate);
        signal.removeEventListener('abort', stopModel);
        if (signal.aborted) return;
        if (!completed || source === 'model') { stop(); return; }
        setAction('compareMine');
      }
      if (clip) await playClip(clip, 1, signal);
      if (!signal.aborted) stop();
    } catch {
      if (signal.aborted) return;
      setError(source === 'model' ? '示範播放失敗，請稍後再試。' : '播放失敗，請按「回放錄音」再試一次。');
      stop();
    }
  }

  function finishRecording() {
    const capture = recorder.current;
    if (capture?.state === 'recording') capture.stop();
  }

  async function record() {
    if (!supported || !canRecord) return;
    const signal = begin('permission');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const release = () => stream.getTracks().forEach(track => track.stop());
      // Permission can be granted after closing the dialog or switching sentences.
      if (signal.aborted) { release(); return; }
      signal.addEventListener('abort', release);
      const capture = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      capture.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      capture.onerror = () => {
        if (!signal.aborted) { setError('錄音中斷，請檢查麥克風後重試。'); stop(); }
      };
      capture.onstop = () => {
        if (signal.aborted) return;
        if (chunks.length) setClip(new Blob(chunks, { type: capture.mimeType || chunks[0].type }));
        else setError('沒有收到錄音，請再試一次。');
        stop();
      };
      capture.start();
      recorder.current = capture;
      setAction('recording');
      setElapsed(0);
      const start = performance.now();
      const tick = window.setInterval(() => setElapsed(Math.min(limit, Math.floor((performance.now() - start) / 1000))), 250);
      const deadline = window.setTimeout(finishRecording, limit * 1000);
      signal.addEventListener('abort', () => {
        window.clearInterval(tick);
        window.clearTimeout(deadline);
        finishRecording();
        recorder.current = null;
      });
    } catch (reason) {
      if (signal.aborted) return;
      setError(reason instanceof DOMException && reason.name === 'NotAllowedError'
        ? '無法使用麥克風。請在網站設定中允許麥克風後重試。'
        : '無法錄音，請檢查麥克風是否可用。');
      stop();
    }
  }

  const idle = action === 'idle';
  const comparing = action === 'compareModel' || action === 'compareMine';
  const recording = action === 'recording';
  const hint = {
    idle: !supported || !canRecord ? '先聽慢速示範，再以原速跟讀，留意語調與停頓。'
      : clip ? '按「對照播放」依序聽示範和你的錄音，比較語調與停頓。' : '先聽示範，再錄下自己的跟讀，留意語調與停頓。',
    model: '正在播放示範…',
    permission: '請允許使用麥克風，授權後即開始錄音。',
    recording: '正在錄音，說完後請按「停止錄音」。',
    mine: '正在播放你的錄音…',
    compareModel: '1 / 2　正在播放示範…',
    compareMine: '2 / 2　正在播放你的錄音…',
  }[action];

  return <section className="dh-shadowing">
    <div className="sh-head">
      <h2 id="shadowing-title"><AudioLines aria-hidden="true" size={20} />Shadowing 跟讀</h2>
      <button type="button" aria-label="關閉跟讀" onClick={() => { stop(); onClose(); }}><X aria-hidden="true" size={18} /></button>
    </div>
    <p className="sh-text" lang="ko">{text}</p>
    <div className="sh-speed" role="group" aria-label="示範語速">
      {[0.75, 1].map(speed => <button type="button" key={speed} aria-pressed={rate === speed}
        disabled={!idle} onClick={() => setRate(speed)}>{speed === 1 ? '原速' : '慢速'} {speed}×</button>)}
    </div>
    <p className="sh-hint" role="status">{hint}</p>
    {recording && <div className="sh-time">
      <progress aria-label="錄音秒數" max={limit} value={elapsed} />
      <span>{elapsed} / {limit} 秒</span>
    </div>}
    <div className="sh-actions">
      <button type="button" disabled={!idle && action !== 'model'} onClick={() => idle ? void play('model') : stop()}>
        {action === 'model' ? <><Square size={15} />停止示範</> : <><Volume2 size={16} />播放示範</>}
      </button>
      <button type="button" className={recording ? 'sh-stop' : !clip ? 'sh-primary' : ''}
        disabled={!supported || !canRecord || !(idle || recording || action === 'permission')}
        onClick={() => recording ? finishRecording() : idle ? void record() : stop()}>
        {recording ? <><Square size={15} />停止錄音</> : action === 'permission' ? '取消錄音' : <><Mic size={16} />{clip ? '重新錄音' : '開始錄音'}</>}
      </button>
      {clip && <>
        <button type="button" disabled={!idle && action !== 'mine'} onClick={() => idle ? void play('mine') : stop()}>
          {action === 'mine' ? <><Square size={15} />停止回放</> : <><Play size={15} />回放錄音</>}
        </button>
        <button type="button" className="sh-primary" disabled={!idle && !comparing} onClick={() => idle ? void play('compareModel') : stop()}>
          {comparing ? <><Square size={15} />停止對照</> : <><Headphones size={16} />對照播放</>}
        </button>
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    <small>{!canRecord ? '請先結束即時對話，再回到這句錄音。' : !supported ? '錄音需要支援 MediaRecorder 的 HTTPS 瀏覽器。'
      : '最長錄音 30 秒，僅暫存於此裝置。關閉跟讀或切換分頁即清除。'}</small>
  </section>;
}
