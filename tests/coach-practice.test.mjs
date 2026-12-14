import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeChecks, summarize } from '../shared/coach-progress.mjs';
import { koreanSentences } from '../shared/korean-sentences.mjs';
import { pcmWav } from '../shared/pcm-wav.mjs';

test('sentence practice preserves line breaks, quotes, consecutive endings and decimals', () => {
  const lines = koreanSentences('안녕\n오늘은 2.5시간 걸려요. “정말요?!” 中文。\n다음 주에 봐요');
  assert.deepEqual(lines, ['안녕', '오늘은 2.5시간 걸려요.', '“정말요?!”', '中文。', '다음 주에 봐요']);
});

test('weaknesses count affected messages once, discard untrusted fields, replace repeats and bound history', () => {
  const checks = normalizeChecks([
    {id: '1', categories: ['particle', 'particle', 'tense'], text: 'private'},
    {id: '2', categories: []}, {id: '1', categories: ['ending']},
    {id: '3', categories: ['tense']}, {id: '4', categories: ['__proto__']}, null,
  ]);
  assert.equal(checks.length, 3);
  assert.deepEqual(checks[0], {id: '1', categories: ['particle', 'tense']});
  assert.deepEqual(summarize(checks), {
    clean: 1, weaknesses: [{ category: 'tense', count: 2 }, { category: 'particle', count: 1 }],
  });
  assert.deepEqual(normalizeChecks('invalid'), []);
  assert.equal(normalizeChecks(Array.from({ length: 150 }, (_, i) => ({id: String(i), categories: []}))).at(-1).id, '99');
});

test('sentence playback uses unchanged mono PCM in a 24 kHz WAV and rejects broken audio', async () => {
  const samples = Buffer.from([0, 0, 255, 127, 0, 128]);
  const blob = pcmWav(samples.toString('base64'));
  const wav = Buffer.from(await blob.arrayBuffer());
  assert.equal(blob.type, 'audio/wav');
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), samples.length);
  assert.deepEqual(wav.subarray(44), samples);
  for (const input of ['', 'AA==', '*']) assert.throws(() => pcmWav(input));
});
