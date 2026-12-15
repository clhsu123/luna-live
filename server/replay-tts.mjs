import express from 'express';
import { ProviderError } from './avatar-provider.mjs';
import { synthesizeWithOpenAI, validReplayText } from './openai-tts.mjs';

export function installReplayTts(app, { synthesize = synthesizeWithOpenAI } = {}) {
  const requests = new Map();
  app.post('/api/replay-tts', express.json({ limit: '8kb' }), async (req, res) => {
    const origin = process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL;
    if (!origin || !URL.canParse(origin) || req.get('origin') !== new URL(origin).origin) return res.status(403).json({ error: 'origin_not_allowed' });
    const text = req.body?.text;
    if (!validReplayText(text)) return res.status(400).json({ error: 'invalid_replay_text' });
    const now = Date.now(), ip = req.ip || 'local';
    for (const [address, hits] of requests) if (hits.every(t => now - t > 60_000)) requests.delete(address);
    const hits = (requests.get(ip) || []).filter(t => now - t < 60_000);
    if (hits.length >= 8) return res.status(429).json({ error: 'replay_rate_limited' });
    hits.push(now); requests.set(ip, hits);
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
      const result = await synthesize(text.trim(), { signal: controller.signal });
      if (!controller.signal.aborted) res.json({ audio: result.audio, duration: result.duration });
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof ProviderError && [429, 503].includes(error.status) ? error.status : 502;
      res.status(status).json({ error: 'replay_unavailable' });
    }
  });
}
