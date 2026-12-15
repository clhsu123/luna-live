import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { installReplayTts } from '../server/replay-tts.mjs';

function setup(t, synthesize) {
  const previous = process.env.APP_ORIGIN;
  const base = 'https://luna.example';
  process.env.APP_ORIGIN = base;
  const app = express();
  installReplayTts(app, { synthesize });
  const server = app.listen(0);
  t.after(() => {
    if (previous === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = previous;
    return new Promise(resolve => server.close(resolve));
  });
  const url = `http://127.0.0.1:${server.address().port}/api/replay-tts`;
  const send = globalThis.fetch;
  return (text, origin = base, signal) => send(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ text }), signal,
  });
}

test('replay retains the origin, text and request limits', async t => {
  const calls = [];
  const send = setup(t, async text => {
    calls.push(text);
    return { audio: 'AAAAAA==', duration: 4 / 48000 };
  });
  assert.equal((await send('안녕하세요.', 'https://other.example')).status, 403);
  assert.equal((await send('x'.repeat(2001))).status, 400);
  assert.equal((await send('  ')).status, 400);
  const good = await send(' 안녕하세요. ');
  assert.equal(good.status, 200);
  assert.deepEqual(await good.json(), { audio: 'AAAAAA==', duration: 4 / 48000 });
  assert.deepEqual(calls, ['안녕하세요.']);
  for (let n = 1; n < 8; n++) assert.equal((await send('안녕')).status, 200);
  assert.equal((await send('안녕')).status, 429);
  assert.equal(calls.length, 8);
});

test('default replay uses OpenAI PCM and responds safely to missing keys or provider failures', async t => {
  const previous = process.env.OPENAI_API_KEY;
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = previous;
  });
  const send = setup(t);
  const urls = [];
  const replies = [
    new Response(Buffer.alloc(480), { headers: { 'Content-Type': 'audio/pcm' } }),
    new Response('private', { status: 401 }),
    new Response('private', { status: 429 }),
  ];
  t.mock.method(globalThis, 'fetch', async url => { urls.push(url); return replies.shift(); });
  delete process.env.OPENAI_API_KEY;
  assert.equal((await send('안녕')).status, 503);
  assert.equal(urls.length, 0);
  process.env.OPENAI_API_KEY = 'test-only';
  assert.deepEqual(await (await send('안녕')).json(), { audio: Buffer.alloc(480).toString('base64'), duration: 0.01 });
  for (const status of [502, 429]) {
    const response = await send('안녕');
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: 'replay_unavailable' });
  }
  assert.deepEqual(urls, Array(3).fill('https://api.openai.com/v1/audio/speech'));
});

test('disconnecting replay cancels pending synthesis', { timeout: 5000 }, async t => {
  const controller = new AbortController();
  let onCancel;
  const cancelled = new Promise(resolve => { onCancel = resolve; });
  const send = setup(t, (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { onCancel(); reject(signal.reason); });
    controller.abort();
  }));
  await assert.rejects(send('안녕', undefined, controller.signal), { name: 'AbortError' });
  await cancelled;
});
