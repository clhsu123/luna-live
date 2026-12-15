import test from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeWithOpenAI } from '../server/openai-tts.mjs';

const oldSettings = { XAI_API_KEY: 'retired', XAI_TTS_VOICE: 'eve', AI_PROVIDER: 'xai', CHAT_OUTPUT: 'xai-tts' };
const env = { ...oldSettings, OPENAI_API_KEY: ' test-only ' };
const pcm = (bytes, type = 'audio/pcm') => new Response(bytes, { headers: { 'Content-Type': type } });

test('replay requests OpenAI speech only and derives duration from raw 24 kHz PCM16', async () => {
  const samples = Buffer.alloc(480);
  samples.writeInt16LE(-512);
  for (const type of ['audio/pcm; rate=24000; channels=1', 'application/octet-stream']) {
    let request;
    const result = await synthesizeWithOpenAI(' 안녕하세요. ', { env, fetchImpl: async (url, options) => {
      request = { url, ...options };
      return pcm(samples, type);
    } });
    assert.equal(request.url, 'https://api.openai.com/v1/audio/speech');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer test-only');
    assert.deepEqual(JSON.parse(request.body), {
      model: 'gpt-4o-mini-tts', voice: 'marin', input: '안녕하세요.', response_format: 'pcm',
    });
    assert.deepEqual(result, { audio: samples.toString('base64'), duration: 0.01 });
  }
});

test('missing OpenAI credentials or invalid text never trigger synthesis or fallback', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; };
  for (const key of [undefined, '   ', 'sk-proj-REPLACE_ME']) {
    await assert.rejects(synthesizeWithOpenAI('안녕', { env: { ...oldSettings, OPENAI_API_KEY: key }, fetchImpl }),
      { code: 'openai_tts_not_configured', status: 503 });
  }
  for (const text of [null, 1, ' ', '가'.repeat(2001)]) {
    await assert.rejects(synthesizeWithOpenAI(text, { env, fetchImpl }), { status: 400 });
  }
  assert.equal(calls, 0);
});

test('replay rejects invalid media types, sample formats, empty buffers and partial samples', async () => {
  for (const response of [
    pcm(Buffer.alloc(2), 'audio/mpeg'), pcm(Buffer.alloc(2), 'audio/pcm; rate=16000'),
    pcm(Buffer.alloc(2), 'audio/pcm; channels=2'), pcm(Buffer.alloc(0)), pcm(Buffer.alloc(1)),
    Response.json({ error: 'private' }),
  ]) {
    await assert.rejects(synthesizeWithOpenAI('hi', { env, fetchImpl: async () => response }),
      { code: 'openai_tts_invalid_response', status: 502 });
  }
});

test('replay bounds streamed PCM even when no Content-Length is provided', async () => {
  let cancelled = false;
  let count = 0;
  const chunk = Buffer.alloc(1024 * 1024);
  const stream = new ReadableStream({
    pull(controller) { if (count++ < 20) controller.enqueue(chunk); else controller.close(); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(synthesizeWithOpenAI('hi', { env, fetchImpl: async () => pcm(stream) }),
    { code: 'openai_tts_invalid_response' });
  assert.equal(cancelled, true);
});

test('TTS cancellation propagates to the provider and discards late audio', async () => {
  const controller = new AbortController();
  let forwarded;
  await assert.rejects(synthesizeWithOpenAI('hi', { env, signal: controller.signal, fetchImpl: async (_, options) => {
    forwarded = options.signal;
    controller.abort();
    return pcm(Buffer.alloc(2));
  } }), { name: 'AbortError' });
  assert.equal(forwarded.aborted, true);
});

test('upstream status and transport failures never reveal provider details', async () => {
  for (const status of [401, 403, 429, 500]) {
    await assert.rejects(synthesizeWithOpenAI('hi', {
      env, fetchImpl: async () => new Response('private', { status }),
    }), { status: status === 429 ? 429 : 502, message: /^openai_tts_(request_failed|rate_limited)$/ });
  }
  await assert.rejects(synthesizeWithOpenAI('hi', { env, fetchImpl: async () => { throw Error('private'); } }),
    { status: 502, message: 'openai_tts_unavailable' });
});
