// Keep the same media element for the two halves of a comparison. Some
// browsers grant playback permission per element. Only one clip plays at once.
let audio: HTMLAudioElement | undefined;

export function playClip(clip: Blob, rate: number, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve(false);
  const player = audio ??= new Audio();
  return new Promise<boolean>((resolve, reject) => {
    const url = URL.createObjectURL(clip);
    const cancel = () => finish(false);
    function finish(complete: boolean, error?: Error) {
      if (player.src !== url) return;
      signal.removeEventListener('abort', cancel);
      player.onended = player.onerror = null;
      player.pause();
      player.removeAttribute('src');
      player.load();
      URL.revokeObjectURL(url);
      if (error) reject(error);
      else resolve(complete);
    }
    signal.addEventListener('abort', cancel, { once: true });
    // Loading another source may restore the default rate. Set both so that
    // a slow model can alternate with a normal-speed learner recording.
    player.defaultPlaybackRate = rate;
    player.src = url;
    player.onended = () => finish(true);
    player.onerror = () => finish(false, Error('playback_failed'));
    player.preservesPitch = true;
    player.playbackRate = rate;
    void player.play().catch(error => finish(false, error));
  });
}
