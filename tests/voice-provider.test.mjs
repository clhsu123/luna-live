import test from 'node:test';
import assert from 'node:assert/strict';
import { voiceProvider, normalizeVoiceEvent } from '../server/voice-provider.mjs';

const retired = {
  AI_PROVIDER: 'xai', CHAT_PROVIDER: 'xai', CHAT_OUTPUT: 'xai-tts',
  XAI_API_KEY: 'retired', XAI_VOICE: 'eve', XAI_REALTIME_MODEL: 'grok-voice-latest',
};

test('only a usable OpenAI key enables Realtime even when old settings remain', () => {
  for (const key of [undefined, '  ', 'sk-proj-REPLACE_ME']) {
    const config = voiceProvider({ ...retired, OPENAI_API_KEY: key });
    assert.equal(config.name, 'openai');
    assert.equal(config.configured, false);
    assert.equal(config.apiKey, undefined);
  }
  const settings = { OPENAI_API_KEY: ' test ', OPENAI_REALTIME_MODEL: 'gpt-realtime-mini' };
  const config = voiceProvider({ ...settings, ...retired });
  assert.equal(config.configured, true);
  assert.equal(config.apiKey, 'test');
  assert.equal(config.url, 'wss://api.openai.com/v1/realtime?model=gpt-realtime-mini');
  for (const mode of ['manual', 'automatic']) {
    const session = config.session('Korean practice', mode);
    assert.deepEqual(session, voiceProvider(settings).session('Korean practice', mode));
    assert.deepEqual(session.output_modalities, ['audio']);
    assert.deepEqual(session.audio.output, { format: { type: 'audio/pcm', rate: 24000 }, voice: 'marin' });
    assert.equal(session.audio.input.transcription.model, 'gpt-4o-mini-transcribe');
  }
});

test('older Realtime transcripts normalize without losing IDs or text', () => {
  for (const suffix of ['delta', 'done']) {
    const e = { type: `response.audio_transcript.${suffix}`, response_id: 'r', item_id: 'i', delta: '你好', transcript: '你好' };
    assert.deepEqual(normalizeVoiceEvent(e), { ...e, type: `response.output_audio_transcript.${suffix}` });
  }
});
