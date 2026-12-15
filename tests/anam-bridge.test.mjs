import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { WebSocket } from 'ws';
import { installDigitalHuman } from '../server/digital-human.mjs';

const waitFor = async fn => {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw Error('event timeout');
};

test('Anam coexists with LiveAvatar and streams manual OpenAI turns without a second voice key', async t => {
  const app = express(), server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const old = { ...process.env };
  Object.assign(process.env, {
    APP_ORIGIN: origin, OPENAI_API_KEY: 'openai-test', LUNA_USER_CONTEXT: '',
    ANAM_API_KEY: 'anam-test', ANAM_AVATAR_ID: 'avatar-test', ANAM_AVATAR_MAP: '{}',
  });
  for (const key of ['XAI_API_KEY', 'AI_PROVIDER', 'CHAT_PROVIDER', 'CHAT_OUTPUT']) delete process.env[key];
  const sent = [], events = [];
  let ws, connection;
  const ai = new EventEmitter();
  const emit = event => ai.emit('message', JSON.stringify(event));
  const closeLive = installDigitalHuman(app, server);
  const closeAnam = installDigitalHuman(app, server, {
    anam: true,
    providerOverride: {
      create: async () => ({ id: 'test-session', client: { sessionToken: 'scoped' } }),
      stop: async () => {},
    },
    aiSocketFactory(url, options) {
      connection = { url: new URL(url), authorization: options.headers.Authorization };
      ai.readyState = WebSocket.OPEN;
      ai.bufferedAmount = 0;
      ai.close = () => {};
      ai.send = raw => {
        const event = JSON.parse(raw);
        sent.push(event);
        if (event.type === 'session.update') queueMicrotask(() => emit({ type: 'session.updated' }));
      };
      queueMicrotask(() => ai.emit('open'));
      return ai;
    },
  });
  t.after(async () => {
    ws?.terminate();
    await closeLive();
    await closeAnam();
    server.close();
    for (const key of Object.keys(process.env)) if (!(key in old)) delete process.env[key];
    Object.assign(process.env, old);
  });

  const status = await fetch(origin + '/api/anam/status');
  const cookie = status.headers.get('set-cookie').split(';')[0];
  assert.equal((await status.json()).configured, true);
  const history = [
    { id: 'u', role: 'user', text: '記得烏龍茶' },
    { id: 'a', role: 'assistant', text: '記住了！' },
  ];
  const res = await fetch(origin + '/api/anam/sessions', {
    method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'companion', character: 'luna-office', history }),
  });
  assert.equal(res.status, 200);
  const session = await res.json();
  ws = new WebSocket(origin.replace('http', 'ws') + '/api/anam/bridge?ticket=' + session.ticket,
    { origin, headers: { Cookie: cookie } });
  ws.on('message', raw => events.push(JSON.parse(raw)));
  await once(ws, 'open');
  await waitFor(() => events.some(e => e.type === 'bridge.ready'));
  assert.equal(connection.url.origin, 'wss://api.openai.com');
  assert.equal(connection.url.pathname, '/v1/realtime');
  assert.equal(connection.authorization, 'Bearer openai-test');
  assert.equal(sent[0].session.type, 'realtime');
  assert.equal(sent[0].session.audio.input.turn_detection, null);
  assert.deepEqual(sent[0].session.output_modalities, ['audio']);
  assert.deepEqual(sent.slice(1).map(e => e.item), [
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: history[0].text }] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: history[1].text }] },
  ]);

  for (const turn of [1, 2]) {
    const id = 'response-' + turn;
    const input = Buffer.alloc(4800, turn);
    const delta = Buffer.alloc(4800, turn + 10).toString('base64');
    ws.send(JSON.stringify({ type: 'turn.start' }));
    ws.send(input);
    ws.send(JSON.stringify({ type: 'turn.end' }));
    await waitFor(() => sent.filter(e => e.type === 'response.create').length === turn);
    assert.deepEqual(sent.slice(-3), [
      { type: 'input_audio_buffer.append', audio: input.toString('base64') },
      { type: 'input_audio_buffer.commit' },
      { type: 'response.create' },
    ]);
    emit({ type: 'response.created', response: { id } });
    emit({ type: 'response.output_audio.delta', response_id: id, item_id: 'item-' + turn, delta });
    await waitFor(() => events.filter(e => e.type === 'anam.audio').length === turn);
    assert.equal(events.filter(e => e.type === 'anam.audio').at(-1).audio, delta);
    emit({ type: 'response.output_audio.done', response_id: id });
    emit({ type: 'response.done', response: { id, status: 'completed' } });
    await waitFor(() => events.filter(e => e.type === 'anam.audio.end').length === turn);
  }
  const interruptions = events.filter(e => e.type === 'anam.interrupt').length;
  ws.send(JSON.stringify({ type: 'interrupt' }));
  await waitFor(() => events.filter(e => e.type === 'anam.interrupt').length > interruptions);
  assert.equal(sent.filter(e => e.type === 'input_audio_buffer.commit').length, 2);
  assert.equal(sent.some(e => e.type === 'response.cancel'), false);
  assert.equal(events.some(e => e.type === 'bridge.error'), false);
});
