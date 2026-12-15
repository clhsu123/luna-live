import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { WebSocket } from 'ws';
import { installDigitalHuman } from '../server/digital-human.mjs';
import { voiceProvider } from '../server/voice-provider.mjs';

const until = async fn => {
  for (let n = 0; n < 200; n++) {
    if (fn()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw Error('event timeout');
};

test('manual remains the default and OpenAI VAD enables native audio even with legacy settings', () => {
  const voice = voiceProvider({ CHAT_PROVIDER: 'xai', OPENAI_API_KEY: 'test', CHAT_OUTPUT: 'xai-tts' });
  assert.equal(voice.session('test').audio.input.turn_detection, null);
  const automatic = voice.session('test', 'automatic');
  assert.deepEqual(automatic.audio.input.turn_detection, {
    type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: 800,
    create_response: true, interrupt_response: true,
  });
  assert.deepEqual(automatic.output_modalities, ['audio']);
  assert.throws(() => voice.session('test', 'typo'), /invalid_turn_mode/);
});

test('OpenAI automatic input, VAD interruption, transcription, mute and stale-output guards', async t => {
  const old = { ...process.env }, app = express(), server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, {
    APP_ORIGIN: origin, OPENAI_API_KEY: 'test', CHAT_PROVIDER: 'openai', CHAT_OUTPUT: 'xai-tts',
    LUNA_USER_CONTEXT: '',
  });
  delete process.env.XAI_API_KEY;
  const sent = [], events = [];
  const ai = new EventEmitter();
  const emit = event => ai.emit('message', JSON.stringify(event));
  let ws;
  const close = installDigitalHuman(app, server, {
    portrait: true,
    aiSocketFactory() {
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
    await close();
    server.close();
    for (const key of Object.keys(process.env)) if (!(key in old)) delete process.env[key];
    Object.assign(process.env, old);
  });
  const status = await fetch(origin + '/api/portrait/status');
  const cookie = status.headers.get('set-cookie').split(';')[0];
  assert.equal((await status.json()).configured, true);
  const create = turnMode => fetch(origin + '/api/portrait/sessions', {
    method: 'POST', headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'companion', turnMode }),
  });
  assert.equal((await create('unknown')).status, 400);
  const res = await create('automatic');
  assert.equal(res.status, 200);
  const session = await res.json();
  ws = new WebSocket(origin.replace('http', 'ws') + '/api/portrait/bridge?ticket=' + session.ticket,
    { origin, headers: { Cookie: cookie } });
  ws.on('message', raw => events.push(JSON.parse(raw)));
  await once(ws, 'open');
  await until(() => events.some(e => e.type === 'bridge.ready'));
  assert.equal(sent[0].session.audio.input.turn_detection.type, 'server_vad');
  assert.deepEqual(sent[0].session.output_modalities, ['audio']);

  const count = type => sent.filter(e => e.type === type).length;
  const received = type => events.filter(e => e.type === type).length;
  const send = event => ws.send(JSON.stringify(event));
  const blocked = async client_id => {
    send({ type: 'text', client_id, text: client_id });
    await until(() => events.some(e => e.type === 'turn.text_blocked' && e.client_id === client_id));
    assert(!sent.some(e => e.item?.content?.[0]?.text === client_id));
  };

  // Before speech detection the bridge must already be streaming microphone input.
  ws.send(Buffer.alloc(4800));
  await until(() => count('input_audio_buffer.append') === 1);
  emit({ type: 'input_audio_buffer.speech_started', item_id: 'u1', audio_start_ms: 0 });
  await blocked('typed-while-speaking');
  emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u1', audio_end_ms: 300 });
  // VAD owns commit/create. A text request arriving afterwards confirms both
  // obsolete manual messages have been processed before checking the counts.
  send({ type: 'turn.start' });
  send({ type: 'turn.end' });
  await blocked('typed-before-response');
  assert.equal(count('input_audio_buffer.commit'), 0);
  assert.equal(count('response.create'), 0);
  emit({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: '你好' });
  await until(() => events.some(e => e.item_id === 'u1' && e.transcript === '你好'));
  emit({ type: 'response.created', response: { id: 'r1' } });
  const frame = {
    type: 'response.output_audio.delta', response_id: 'r1', item_id: 'assistant1',
    delta: Buffer.alloc(480, 1).toString('base64'),
  };
  emit(frame);
  await until(() => received('portrait.audio') === 1);

  // VAD cancels its own response. Clear queued playback and truncate the item
  // without sending a duplicate response.cancel back to OpenAI.
  const interruptions = received('portrait.interrupt');
  emit({ type: 'input_audio_buffer.speech_started', item_id: 'u2', audio_start_ms: 500 });
  await until(() => received('portrait.interrupt') > interruptions);
  assert.equal(count('response.cancel'), 0);
  const truncate = sent.find(e => e.type === 'conversation.item.truncate');
  assert.equal(truncate.item_id, 'assistant1');
  assert.ok(truncate.audio_end_ms >= 0 && truncate.audio_end_ms <= 10);
  emit(frame);
  emit({ type: 'response.done', response: { id: 'r1', status: 'failed', status_details: { error: { message: 'late failure' } } } });
  emit({ type: 'response.output_audio_transcript.done', response_id: 'r1', transcript: 'stale completion' });

  send({ type: 'input.mute', muted: true });
  await until(() => count('input_audio_buffer.clear') === 1);
  ws.send(Buffer.alloc(4800, 2));
  // A delayed stop for the cleared input must not create a pending response.
  emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u2', audio_end_ms: 1000 });
  send({ type: 'input.mute', muted: false });
  const resumed = Buffer.alloc(4800, 3);
  ws.send(resumed);
  send({ type: 'text', client_id: 'after-mute', text: 'accepted after cleared utterance' });
  await until(() => events.some(e => e.type === 'text.accepted' && e.client_id === 'after-mute'));
  assert.equal(count('input_audio_buffer.append'), 2);
  assert.equal(sent.filter(e => e.type === 'input_audio_buffer.append').at(-1).audio, resumed.toString('base64'));
  assert.equal(count('response.create'), 1);
  assert.equal(received('portrait.audio'), 1);
  assert(!events.some(e => e.transcript === 'stale completion'));

  emit({ type: 'response.created', response: { id: 'typed-after-mute' } });
  emit({ type: 'response.done', response: { id: 'typed-after-mute', status: 'completed' } });
  emit({ type: 'input_audio_buffer.speech_started', item_id: 'u-next', audio_start_ms: 1100 });
  // An obsolete stop must not steal ownership of the current utterance either.
  emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u2', audio_end_ms: 1000 });
  await blocked('during-next');
  assert.equal(received('input_audio_buffer.speech_stopped'), 1);
  emit({ type: 'input_audio_buffer.speech_stopped', item_id: 'u-next', audio_end_ms: 1400 });
  emit({ type: 'response.created', response: { id: 'r2' } });
  // A stale completion cannot make a newer response inactive. An explicit
  // interruption should still send exactly one cancellation for that response.
  emit({ type: 'response.done', response: { id: 'r1', status: 'cancelled' } });
  send({ type: 'interrupt' });
  await until(() => count('response.cancel') === 1);
  assert.equal(sent.find(e => e.type === 'response.cancel').response_id, 'r2');
  assert.equal(count('input_audio_buffer.commit'), 0);
  assert.equal(count('response.create'), 1);
  assert.equal(received('bridge.error'), 0);
});
