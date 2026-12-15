import { openaiKey, OPENAI_VOICE } from './openai-config.mjs';

// The key stays on the server. Only expose name and configured to the client.
export function voiceProvider(env = process.env) {
  const apiKey = openaiKey(env);
  const model = env.OPENAI_REALTIME_MODEL?.trim() || 'gpt-realtime';
  return {
    name: 'openai', apiKey, model, configured: Boolean(apiKey),
    url: `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`,
    session(instructions, turnMode = 'manual') {
      if (!['manual', 'automatic'].includes(turnMode)) throw Error('invalid_turn_mode');
      const format = { type: 'audio/pcm', rate: 24000 };
      return {
        type: 'realtime', instructions, output_modalities: ['audio'],
        audio: {
          input: {
            format,
            transcription: { model: 'gpt-4o-mini-transcribe' },
            turn_detection: turnMode === 'automatic' ? {
              type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300,
              silence_duration_ms: 800, create_response: true, interrupt_response: true,
            } : null,
          },
          output: { format, voice: OPENAI_VOICE },
        },
      };
    },
  };
}

// Support both older and current Realtime event names.
const aliases = {
  'response.audio.delta': 'response.output_audio.delta',
  'response.audio.done': 'response.output_audio.done',
  'response.audio_transcript.delta': 'response.output_audio_transcript.delta',
  'response.audio_transcript.done': 'response.output_audio_transcript.done',
};
export function normalizeVoiceEvent(event) {
  return Object.hasOwn(aliases, event.type) ? { ...event, type: aliases[event.type] } : event;
}
