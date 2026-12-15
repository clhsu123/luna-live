// Shared server-side settings for Realtime, Korean Coach and speech replay.
export const OPENAI_VOICE = 'marin';

export function openaiKey(env = process.env) {
  const key = env.OPENAI_API_KEY?.trim();
  return key && !key.includes('REPLACE_ME') ? key : undefined;
}
