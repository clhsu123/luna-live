import { MIMEType } from 'node:util';
import { ProviderError } from './avatar-provider.mjs';
import { OPENAI_VOICE, openaiKey } from './openai-config.mjs';

const bytesPerSecond = 24_000 * 2; // OpenAI PCM is mono, signed 16-bit little endian.
const maxBytes = bytesPerSecond * 300;

export function validReplayText(text) {
  return typeof text === 'string' && text.length <= 2000 && Boolean(text.trim());
}

async function readPcm(response, signal) {
  const { essence, params } = new MIMEType(response.headers.get('content-type'));
  if (!['audio/pcm', 'application/octet-stream'].includes(essence) ||
      (params.has('rate') && params.get('rate') !== '24000') ||
      (params.has('channels') && params.get('channels') !== '1') ||
      Number(response.headers.get('content-length')) > maxBytes) {
    throw new ProviderError('openai_tts_invalid_response');
  }
  // Streaming responses can lack Content-Length. Bound memory as chunks arrive.
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    signal.throwIfAborted();
    length += chunk.byteLength;
    if (length > maxBytes) throw new ProviderError('openai_tts_invalid_response');
    chunks.push(chunk);
  }
  signal.throwIfAborted();
  if (!length || length % 2) throw new ProviderError('openai_tts_invalid_response');
  return { audio: Buffer.concat(chunks, length).toString('base64'), duration: length / bytesPerSecond };
}

// Replay and sentence practice only. Live turns use the Realtime audio stream.
export async function synthesizeWithOpenAI(text, { env = process.env, fetchImpl = fetch, signal } = {}) {
  if (!validReplayText(text)) throw new ProviderError('invalid_replay_text', 400);
  const key = openaiKey(env);
  if (!key) throw new ProviderError('openai_tts_not_configured', 503);

  const deadline = AbortSignal.timeout(45_000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let response;
  try {
    requestSignal.throwIfAborted();
    response = await fetchImpl('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: OPENAI_VOICE, input: text.trim(), response_format: 'pcm' }),
      signal: requestSignal,
    });
    if (response.status === 429) throw new ProviderError('openai_tts_rate_limited', 429);
    if (!response.ok) throw new ProviderError('openai_tts_request_failed');
    return await readPcm(response, requestSignal);
  } catch (error) {
    if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
    if (signal?.aborted) throw new DOMException('Replay cancelled', 'AbortError');
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('openai_tts_unavailable');
  }
}
