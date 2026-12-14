import { playClip } from './playClip';
import { useEffect, useRef, useState } from 'react';
import { AudioLines, Square, Turtle } from 'lucide-react';
import { pcmWav } from '../shared/pcm-wav.mjs';
import { Shadowing } from './Shadowing';

type Target = { id: string; text: string };
export type Practice = ReturnType<typeof useSentencePractice>;

export function useSentencePractice(blocked: boolean, onInterrupted: () => void) {
  const [shadow, setShadow] = useState<Target | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const player = useRef<AbortController | null>(null);
  const practicing = useRef(false);
  const resumeAt = useRef(0);
  const cache = useRef(new Map<string, Blob>());

  // Gate the live AudioWorklet synchronously, including the last partial
  // 100 ms capture frame. Preserve the user's explicit mute preference.
  function inputPaused() {
    return document.hidden || practicing.current || !!player.current || performance.now() < resumeAt.current;
  }
  function stopModel() {
    if (player.current) {
      player.current.abort();
      player.current = null;
      resumeAt.current = performance.now() + 180;
    }
    setPlaying(null);
  }
  function close() {
    stopModel();
    if (practicing.current) resumeAt.current = performance.now() + 180;
    practicing.current = false;
    setShadow(null);
    setError(null);
  }
  function interrupt() {
    if (practicing.current) onInterrupted();
    close();
  }
  function open(target: Target) {
    if (blocked) return;
    stopModel();
    practicing.current = true;
    setError(null);
    setShadow(target);
  }
  async function play({ id, text }: Target, rate: number) {
    if (blocked) return false;
    stopModel();
    const controller = new AbortController();
    player.current = controller;
    setError(null);
    setPlaying(id);
    const timer = window.setTimeout(() => controller.abort(), 50_000);
    try {
      let clip = cache.current.get(text);
      if (!clip) {
        const response = await fetch('/api/replay-tts', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }), signal: controller.signal,
        });
        if (!response.ok) throw Error(String(response.status));
        const data = await response.json();
        if (controller.signal.aborted) return false;
        clip = pcmWav(data.audio);
        const clips = cache.current;
        if (clip.size <= 4_000_000) {
          if (clips.size >= 8) clips.delete(clips.keys().next().value!);
          clips.set(text, clip);
        }
      }
      window.clearTimeout(timer);
      return await playClip(clip, rate, controller.signal);
    } catch (e) {
      if (player.current === controller) {
        const limited = e instanceof Error && e.message === '429';
        const tap = e instanceof DOMException && e.name === 'NotAllowedError';
        setError({ id, message: tap ? '瀏覽器已暫停播放，請再點一次播放按鈕。'
          : limited ? '播放次數已達上限，請稍後再試。' : '示範語音暫時無法播放，請再試一次。' });
      }
      return false;
    } finally {
      window.clearTimeout(timer);
      if (player.current === controller) stopModel();
    }
  }

  useEffect(() => () => player.current?.abort(), []);
  useEffect(() => { if (blocked) interrupt(); }, [blocked]);
  useEffect(() => {
    if (!shadow && !playing) return;
    const onHidden = () => { if (document.hidden) interrupt(); };
    document.addEventListener('visibilitychange', onHidden);
    return () => document.removeEventListener('visibilitychange', onHidden);
  }, [shadow, playing]);

  return { blocked, shadow, playing, error, open, close, interrupt, play, stopModel, inputPaused,
    clearClips: () => cache.current.clear() };
}

export function SentenceActions({ practice, id, text }: Target & { practice: Practice }) {
  const active = practice.playing === id;
  if (text.length > 2000) return <small>這句超過播放上限（2,000 字）。</small>;
  return <div className="kc-actions" role="group" aria-label={`練習「${text}」`}>
    <button type="button" disabled={practice.blocked} onClick={() => {
      if (active) practice.stopModel();
      else void practice.play({ id, text }, 0.75);
    }}>
      {active ? <><Square size={13} />停止播放</> : <><Turtle size={15} />慢速 0.75×</>}
    </button>
    <button type="button" disabled={practice.blocked} onClick={() => practice.open({ id, text })}>
      <AudioLines size={15} />跟讀
    </button>
    {practice.error?.id === id && !practice.shadow && <span role="alert">{practice.error.message}</span>}
  </div>;
}

export function PracticeDialog({ practice, connected }: { practice: Practice; connected: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { shadow } = practice;
  useEffect(() => {
    const el = dialog.current;
    if (!el || !shadow) return;
    el.showModal();
    return () => el.close();
  }, [shadow]);
  if (!shadow) return null;
  return <dialog className="kc-dialog" ref={dialog} aria-labelledby="shadowing-title"
    onCancel={practice.close}>
    <Shadowing key={shadow.id} text={shadow.text} canRecord
      onClose={practice.close} stopModel={practice.stopModel}
      playModel={rate => practice.play(shadow, rate)} />
    {connected && <p className="kc-note">跟讀期間暫停傳送對話音訊。自行關閉後恢復原設定，意外中斷時保持靜音。</p>}
    {practice.error && <p role="alert">{practice.error.message}</p>}
  </dialog>;
}
