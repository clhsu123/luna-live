import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { WebSocket } from 'ws';
import { installDigitalHuman } from '../server/digital-human.mjs';

const until = async fn => {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw Error('event timeout');
};

async function bridge(t, route, hasKey = true) {
  const app = express(), server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const prefix = '/api/' + route;
  const old = { ...process.env };
  Object.assign(process.env, {
    APP_ORIGIN: origin, OPENAI_API_KEY: 'openai-test', OPENAI_REALTIME_MODEL: 'realtime-test',
    AI_PROVIDER: 'xai', CHAT_PROVIDER: 'xai', CHAT_OUTPUT: 'xai-tts', XAI_API_KEY: 'unused-test',
    ANAM_API_KEY: 'anam-test', ANAM_AVATAR_ID: 'avatar-test', ANAM_AVATAR_MAP: '{}',
    LUNA_USER_CONTEXT: 'I prefer concise explanations.',
  });
  if (!hasKey) delete process.env.OPENAI_API_KEY;
  // Keep the HTTP client local. Any separate synthesis or fallback request fails the test.
  const localFetch = globalThis.fetch;
  const unexpected = t.mock.method(globalThis, 'fetch', async () => { throw Error('unexpected HTTP provider request'); });
  const sent = [], events = [], connections = [];
  let ws, close;
  t.after(async () => {
    ws?.terminate();
    await close?.();
    server.close();
    for (const key of Object.keys(process.env)) if (!(key in old)) delete process.env[key];
    Object.assign(process.env, old);
    assert.equal(unexpected.mock.callCount(), 0);
  });

  const ai = new EventEmitter();
  const emit = event => ai.emit('message', JSON.stringify(event));
  const create = t.mock.fn(async () => ({ id: 'test-session', client: { sessionToken: 'scoped' } }));
  close = installDigitalHuman(app, server, {
    anam: route === 'anam', portrait: route === 'portrait',
    providerOverride: { create, stop: async () => {} },
    aiSocketFactory(url, options) {
      connections.push({ url, auth: options.headers.Authorization });
      ai.readyState = WebSocket.OPEN;
      ai.bufferedAmount = 0;
      ai.close = () => { ai.readyState = WebSocket.CLOSED; };
      ai.send = raw => {
        const event = JSON.parse(raw);
        sent.push(event);
        if (event.type === 'session.update') queueMicrotask(() => emit({ type: 'session.updated' }));
      };
      queueMicrotask(() => ai.emit('open'));
      return ai;
    },
  });
  const status = await localFetch(origin + prefix + '/status');
  const cookie = status.headers.get('set-cookie').split(';')[0];
  const info = await status.json();
  assert.equal(info.aiProvider, 'openai');
  assert.equal(info.speechProvider, 'openai');
  assert.equal(info.configured, hasKey);
  assert.doesNotMatch(JSON.stringify(info), /openai-test|unused-test|concise explanations/);
  const res = await localFetch(origin + prefix + '/sessions', {
    method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'companion', character: 'luna-office' }),
  });
  if (!hasKey) {
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'openai_not_configured' });
    assert.equal(create.mock.callCount(), 0);
    assert.equal(connections.length, 0);
    return;
  }
  assert.equal(res.status, 200);
  const { ticket } = await res.json();
  ws = new WebSocket(origin.replace('http', 'ws') + prefix + '/bridge?ticket=' + ticket,
    { origin, headers: { Cookie: cookie } });
  ws.on('message', raw => events.push(JSON.parse(raw)));
  await once(ws, 'open');
  await until(() => events.some(e => e.type === 'bridge.ready'));
  assert.deepEqual(connections, [{
    url: 'wss://api.openai.com/v1/realtime?model=realtime-test', auth: 'Bearer openai-test',
  }]);
  return { ws, ai, emit, events, sent, connections };
}

for (const route of ['anam', 'portrait']) {
  test(`${route}: legacy settings cannot override OpenAI Realtime audio and transcripts`, async t => {
    // Advance the session heartbeat past the former 45-second idle cutoff.
    t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
    const { ws, ai, emit, events, sent } = await bridge(t, route);
    const received = type => events.filter(event => event.type === type);
    assert.equal(sent[0].type, 'session.update');
    const { output_modalities, audio } = sent[0].session;
    assert.deepEqual(output_modalities, ['audio']);
    assert.deepEqual(audio.output.format, { type: 'audio/pcm', rate: 24000 });
    assert.equal(audio.output.voice, 'marin');
    assert.equal(audio.input.transcription.model, 'gpt-4o-mini-transcribe');
    assert.equal(sent.filter(e => e.item?.content?.[0]?.text?.includes('I prefer concise explanations.')).length, 1);
    assert.equal(sent.some(e => e.type === 'response.create'), false);
    t.mock.timers.tick(60_000);
    assert.equal(ws.readyState, WebSocket.OPEN);

    const audioType = route + '.audio';
    const first = Buffer.alloc(480, 1).toString('base64');
    const second = Buffer.alloc(480, 2).toString('base64');
    ws.send(JSON.stringify({ type: 'turn.start' }));
    ws.send(Buffer.alloc(4800));
    ws.send(JSON.stringify({ type: 'turn.end' }));
    await until(() => sent.some(e => e.type === 'input_audio_buffer.commit'));
    const user = { type: 'conversation.item.input_audio_transcription.completed', item_id: 'user1', transcript: '你好' };
    const assistant = { type: 'response.output_audio_transcript.done', response_id: 'r1', transcript: '안녕하세요!' };
    emit(user);
    emit({ type: 'response.created', response: { id: 'r1' } });
    emit({ type: 'response.output_audio_transcript.delta', response_id: 'r1', delta: '안녕' });
    emit({ type: 'response.output_audio.delta', response_id: 'r1', item_id: 'a1', delta: first });
    // Audio reaches the client before response.done, without waiting for synthesis.
    await until(() => received(audioType).length === 1);
    assert.deepEqual(received(user.type), [user]);
    assert.equal(received('response.created')[0].response.id, 'r1');
    assert.equal(received('response.output_audio_transcript.delta')[0].delta, '안녕');
    assert.equal(received(audioType)[0].audio, first);
    assert.equal(received('avatar.speaking')[0].value, true);
    emit({ type: 'response.output_audio.delta', response_id: 'r1', item_id: 'a1', delta: second });
    emit({ type: 'response.output_audio.done', response_id: 'r1' });
    // Finishing the audio track still permits its final transcript, but no
    // more frames and no duplicate end event.
    emit({ type: 'response.output_audio.delta', response_id: 'r1', item_id: 'a1', delta: first });
    emit({ type: 'response.output_audio.done', response_id: 'r1' });
    emit(assistant);
    emit({ type: 'response.done', response: { id: 'r1', status: 'completed' } });
    await until(() => received(assistant.type).length === 1);
    assert.equal(received(audioType + '.end').length, 1);
    assert.deepEqual(received(assistant.type), [assistant]);

    const stale = id => {
      emit({ type: 'response.output_audio.delta', response_id: id, item_id: 'late', delta: first });
      emit({ type: 'response.output_audio.done', response_id: id });
      emit({ type: 'response.output_audio_transcript.done', response_id: id, transcript: 'late' });
    };
    stale('r1');
    ws.send(JSON.stringify({ type: 'text', client_id: 'manual-typed', text: 'second turn' }));
    await until(() => received('text.accepted').some(e => e.client_id === 'manual-typed'));
    assert.ok(sent.some(e => e.item?.content?.[0]?.text === 'second turn'));
    emit({ type: 'response.created', response: { id: 'r2' } });
    emit({ type: 'response.output_audio.delta', response_id: 'r2', item_id: 'a2', delta: second });
    await until(() => received(audioType).length === 3);
    t.mock.timers.tick(6);
    const before = received(route + '.interrupt').length;
    ws.send(JSON.stringify({ type: 'interrupt' }));
    await until(() => received(route + '.interrupt').length > before);
    assert.deepEqual(sent.filter(e => e.type === 'response.cancel'), [{ type: 'response.cancel', response_id: 'r2' }]);
    assert.equal(sent.find(e => e.type === 'conversation.item.truncate' && e.item_id === 'a2').audio_end_ms, 6);
    stale('r2');
    emit({ type: 'response.done', response: { id: 'r2', status: 'cancelled' } });

    // Superseded responses must not inject audio into the new response.
    emit({ type: 'response.created', response: { id: 'r3' } });
    emit({ type: 'response.created', response: { id: 'r4' } });
    stale('r3');
    emit({ type: 'response.output_audio.delta', response_id: 'r4', item_id: 'a4', delta: first });
    // The response completion itself must flush the last frame if the
    // separate output_audio.done event was omitted.
    emit({ type: 'response.done', response: { id: 'r4', status: 'completed' } });
    await until(() => received(audioType + '.end').length >= 2);
    ws.close();
    await once(ws, 'close');
    assert.equal(ai.readyState, WebSocket.CLOSED);
    assert.deepEqual(received(audioType).map(e => e.audio), [first, second, second, first]);
    assert.equal(received(audioType + '.end').length, 2);
    assert.deepEqual(received(assistant.type), [assistant]);
    assert.equal(received('bridge.error').length, 0);
  });

  test(`${route}: legacy credentials alone cannot allocate a session`, async t => {
    await bridge(t, route, false);
  });
}

test('an OpenAI failure closes the bridge without a fallback or leaking upstream details', async t => {
  const warning = t.mock.method(console, 'warn', () => {});
  const { ws, ai, emit, events, connections } = await bridge(t, 'portrait');
  const closed = once(ws, 'close', { signal: AbortSignal.timeout(2000) });
  emit({ type: 'response.created', response: { id: 'failed' } });
  emit({ type: 'response.done', response: {
    id: 'failed', status: 'failed',
    status_details: { error: { code: 'invalid_api_key', message: 'private upstream details' } },
  } });
  await closed;
  assert.equal(ai.readyState, WebSocket.CLOSED);
  assert.equal(connections.length, 1);
  assert.equal(events.find(e => e.type === 'bridge.error')?.code, 'chat_response:authentication');
  const logs = warning.mock.calls.map(call => call.arguments);
  assert.doesNotMatch(JSON.stringify({ events, logs }), /private upstream details|openai-test|unused-test/);
});
