// OpenAI speech replay returns raw 24 kHz, mono, little-endian PCM16. A WAV container
// lets the browser change playback speed without lowering the speaker's pitch.
export function pcmWav(encoded) {
  const raw = atob(encoded);
  if (!raw.length || raw.length % 2) throw Error('invalid_pcm');
  const bytes = new Uint8Array(44 + raw.length);
  const header = new DataView(bytes.buffer);
  const tag = (offset, value) => bytes.set(new TextEncoder().encode(value), offset);
  tag(0, 'RIFF');
  header.setUint32(4, 36 + raw.length, true);
  tag(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 24000, true);
  header.setUint32(28, 48000, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  tag(36, 'data');
  header.setUint32(40, raw.length, true);
  for (let i = 0; i < raw.length; i++) bytes[44 + i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: 'audio/wav' });
}
