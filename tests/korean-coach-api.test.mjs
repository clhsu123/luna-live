import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { installAuth } from '../server/auth.mjs';
import { installKoreanTranslation } from '../server/korean-translation.mjs';

const utterance = { text: '어제 회의에 가요.', mode: 'korean' };
const feedback = {
  corrected: '어제 회의에 갔어요.',
  natural: '어제 회의에 다녀왔어요.',
  business: '어제 회의에 참석했습니다.',
  explanation: '「昨天」要搭配過去式。',
  issues: [{ category: 'tense', before: '가요', after: '갔어요', reason: '已經發生的動作要用過去式。' }],
};
const word = { word: '회의에', context: utterance.text };
const gloss = { ko: '회의', zh: '會議', hanja: '會議', grammar: '名詞 회의 接助詞 에 表示目的地。', hanjaMeaning: '會指聚集，議指討論。' };
const reply = content => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] });

function setup(t, provider = () => reply(feedback)) {
  const env = { OPENAI_API_KEY: 'test-only', KOREAN_TRANSLATION_MODEL: 'test-model', APP_ORIGIN: 'https://luna.example', APP_PASSWORD: 'test-pass' };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const send = globalThis.fetch;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    calls.push(JSON.parse(init.body));
    return provider(calls.at(-1));
  });
  const app = express();
  installAuth(app);
  installKoreanTranslation(app);
  const server = app.listen(0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  const post = (body, route = 'coach', headers = {}) => send(`http://127.0.0.1:${server.address().port}/api/korean/${route}`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from('luna:test-pass').toString('base64'),
      'Content-Type': 'application/json', Origin: env.APP_ORIGIN, ...headers,
    },
    body: JSON.stringify(body),
  });
  return { calls, post };
}

test('coach returns actionable feedback in all modes and only shares the current utterance and mode', async t => {
  const { calls, post } = setup(t, () => reply({ ...feedback, debug: 'private' }));
  for (const mode of ['companion', 'korean', 'business']) {
    const response = await post({ ...utterance, mode, history: ['private'] });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), feedback);
    const body = calls.at(-1);
    assert.equal(body.model, 'test-model');
    assert.deepEqual(body.messages.map(m => m.role), ['system', 'user']);
    assert.deepEqual(JSON.parse(body.messages[1].content), { ...utterance, mode });
  }
});

test('optional register changes never replace a valid original or count as mistakes', async t => {
  const { post } = setup(t, () => reply({ ...feedback, issues: [] }));
  const text = '가'.repeat(4000);
  const response = await post({ ...utterance, text });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...feedback, corrected: text, issues: [] });
});

test('coach rejects unauthenticated, foreign, malformed or unconfigured requests before using the provider', async t => {
  const { calls, post } = setup(t);
  assert.equal((await post(utterance, 'coach', { Authorization: '' })).status, 401);
  assert.equal((await post(utterance, 'coach', { Origin: 'https://elsewhere.example' })).status, 403);
  for (const text of ['', '中文', 'Hello', 15, ['가'], '한'.repeat(4001)]) {
    assert.equal((await post({ ...utterance, text })).status, 400);
  }
  assert.equal((await post({ ...utterance, mode: 'unknown' })).status, 400);
  delete process.env.OPENAI_API_KEY;
  assert.equal((await post(utterance)).status, 503);
  assert.equal(calls.length, 0);
});

test('coach rejects ungrounded edits, malformed results and provider errors without leaking details', async t => {
  const issue = feedback.issues[0];
  const responses = [
    reply({ ...feedback, issues: [{ ...issue, category: 'invented' }] }),
    reply({ ...feedback, issues: [{ ...issue, before: '지난주' }] }),
    reply({ ...feedback, issues: [{ ...issue, after: '갈게요' }] }),
    reply({ ...feedback, issues: Array(9).fill(issue) }),
    reply({ ...feedback, natural: 'private' }),
    reply({ ...feedback, business: null }),
    Response.json({ choices: [{ message: { content: 'private' } }] }),
    new Response('private', { status: 401 }),
  ];
  const { post } = setup(t, () => responses.shift());
  for (let n = responses.length; n > 0; n--) {
    const result = await post(utterance);
    assert.equal(result.status, 502);
    assert.match((await result.json()).error, /^coach_(provider_)?failed$/);
  }
});

test('coach limits requests separately from contextual word lookup', async t => {
  const { calls, post } = setup(t, body => reply(JSON.parse(body.messages[1].content).word ? gloss : feedback));
  for (let i = 0; i < 20; i++) assert.equal((await post(utterance)).status, 200);
  assert.equal((await post(utterance)).status, 429);
  assert.equal(calls.length, 20);
  const response = await post(word, 'word');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), gloss);
});

test('word lookup omits unsupported Hanja explanations and invalid optional fields', async t => {
  const { post } = setup(t, () => reply({ ...gloss, hanja: 'uncertain', grammar: ['에'] }));
  const response = await post(word, 'word');
  assert.deepEqual(await response.json(), { ko: '회의', zh: '會議', hanja: '' });
});
