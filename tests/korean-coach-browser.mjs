import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { MEMORY_KEY } from '../shared/memory.mjs';

// The existing browser harness serves a production build with no provider keys.
const origin = 'http://localhost:18788';
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
  args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const text = '어제 회의에 가요.';
const feedback = {
  corrected: '어제 회의에 갔어요.', natural: '어제 회의에 다녀왔어요.', business: '어제 회의에 참석했습니다.',
  explanation: '「昨天」要搭配過去式。',
  issues: [{ category: 'tense', before: '가요', after: '갔어요', reason: '已經發生的動作要用過去式。' }],
};
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  page.setDefaultTimeout(8000);
  const errors = [], posts = [], clips = [], sessions = [];
  page.on('pageerror', e => errors.push(e.message));
  const login = await page.request.post(origin + '/login', {
    headers: { Origin: origin }, form: { username: 'luna', password: 'local-ui-test' },
  });
  assert(login.ok());
  let failNext = false, holdNext = false, release;
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    const respond = json => route.fulfill({ json });
    switch (url.pathname) {
      case '/api/portrait/status': return respond({ configured: true, roles: ['Startup CTO'] });
      case '/api/portrait/sessions': {
        sessions.push(req.postDataJSON());
        return respond({ id: 'demo', ticket: 'demo' });
      }
      case '/api/portrait/sessions/demo/stop': return respond({ ok: true });
      case '/api/korean/coach': {
        const body = req.postDataJSON();
        posts.push(body);
        if (holdNext) {
          holdNext = false;
          await new Promise(resolve => { release = resolve; });
        }
        if (failNext) {
          failNext = false;
          return route.fulfill({ status: 502, json: { error: 'coach_failed' } });
        }
        return respond(body.text === text ? feedback : { ...feedback, issues: [], corrected: body.text });
      }
      case '/api/korean/word': return respond({
        ko: '회의', zh: '會議', hanja: '會議', grammar: '名詞加上助詞 에。', hanjaMeaning: '會指聚集，議指討論。',
      });
      case '/api/replay-tts':
        clips.push(req.postDataJSON().text);
        return respond({ audio: Buffer.alloc(24000).toString('base64'), duration: 0.5 });
      case '/api/korean/translations': return respond({ translations: ['明天呢？', '好的。'] });
      default: return route.continue();
    }
  });
  let send, frames = 0, pending;
  await page.routeWebSocket('**/api/portrait/bridge*', socket => {
    send = event => socket.send(JSON.stringify(event));
    socket.onMessage(data => {
      if (Buffer.isBuffer(data)) { frames++; return; }
      const event = JSON.parse(data);
      if (event.type === 'text') pending = event;
    });
    send({ type: 'bridge.ready' });
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const form = page.getByLabel('文字訊息');
  const mode = page.getByLabel('對話模式');
  const toggle = page.getByRole('switch', { name: '自動糾錯' });
  const waitFor = async fn => {
    for (let i = 0; i < 100; i++) { if (fn()) return; await page.waitForTimeout(40); }
    throw Error('Timed out waiting for the mock bridge');
  };
  const transcript = (item_id, transcript) => send({ type: 'conversation.item.input_audio_transcription.completed', item_id, transcript });
  await page.goto(origin + '/companion');
  await page.getByLabel('說話方式', { exact: true }).selectOption('automatic');
  await button('開始對話').click();
  await page.locator('input[aria-label="文字訊息"]:enabled').waitFor();
  await form.fill(text);
  await button('傳送').click();
  await waitFor(() => pending);
  assert.equal(posts.length, 0);
  send({ type: 'text.accepted', client_id: pending.client_id });
  await page.getByText('建議修正').waitFor();
  assert.deepEqual(posts, [{ text, mode: 'companion' }]);
  assert.equal(await page.locator('.kc-feedback .dh-korean-line > p').count(), 3);
  assert.deepEqual(await page.locator('.kc-feedback .dh-korean-line > p').allTextContents(),
    [feedback.corrected, feedback.natural, feedback.business]);
  assert.equal(await page.locator('.user .dh-korean-line > p').first().textContent(), text);
  await page.locator('.dh-panel').screenshot({ path: 'artifacts/coach.png' });
  await page.getByRole('button', { name: '회의에，查詢單字' }).first().hover();
  const popup = page.locator('.dh-word-card');
  await popup.getByText('名詞加上助詞 에。', { exact: false }).waitFor();
  await popup.getByText('會指聚集，議指討論。').waitFor();
  await button('加入單字庫').click();
  await page.keyboard.press('Escape');

  send({ type: 'response.output_audio_transcript.done', response_id: 'luna', transcript: '내일은요? 좋아요.' });
  const assistant = page.locator('article.assistant');
  await assistant.getByRole('button', { name: '慢速 0.75×' }).nth(1).click();
  await button('停止播放').waitFor();
  await button('停止播放').waitFor({ state: 'detached' });
  assert.deepEqual(clips, ['좋아요.']);
  await waitFor(() => frames > 0);
  await assistant.getByRole('button', { name: '跟讀', exact: true }).first().click();
  await button('開始錄音').click();
  await button('停止錄音').waitFor();
  const before = frames;
  await page.waitForTimeout(450);
  assert.equal(frames, before, 'practice audio leaked to the live bridge');
  await button('關閉跟讀').click();
  await waitFor(() => frames > before);
  await assistant.getByRole('button', { name: '跟讀', exact: true }).first().click();
  await button('開始錄音').click();
  await button('停止錄音').waitFor();
  send({ type: 'response.created' });
  await button('開啟麥克風').waitFor();
  const interrupted = frames;
  await page.waitForTimeout(400);
  assert.equal(frames, interrupted, 'unexpected resumption after interrupted practice');
  await button('開啟麥克風').click();
  await waitFor(() => frames > interrupted);
  await button('結束對話').click();

  await mode.selectOption('korean');
  await page.getByText('明天呢？').waitFor();
  await button('開始對話').click();
  await page.locator('input[aria-label="文字訊息"]:enabled').waitFor();
  assert.deepEqual(sessions[1].history.map(row => row.text), [text, '내일은요? 좋아요.']);
  transcript('other', '中文');
  transcript('voice', '안녕하세요.');
  transcript('voice', '안녕하세요.');
  await page.getByText('未發現錯誤', { exact: false }).first().waitFor();
  assert.deepEqual(posts.slice(1), [{ text: '안녕하세요.', mode: 'korean' }]);
  await button('結束對話').click();

  await mode.selectOption('business');
  await button('開始對話').click();
  await page.locator('input[aria-label="文字訊息"]:enabled').waitFor();
  await toggle.click();
  transcript('disabled', text);
  await button('AI 糾錯').waitFor();
  assert.equal(posts.length, 2);
  failNext = true;
  await button('AI 糾錯').click();
  await button('重新分析').click();
  await page.locator('.kc-edit').nth(1).waitFor();
  assert.deepEqual(posts.slice(2), Array(2).fill({ text, mode: 'business' }));
  await button('結束對話').click();

  await page.goto(origin + '/anam');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  assert.equal(await page.locator('article.user').count(), 4);
  assert.equal(posts.length, 4, 'history must never be auto-submitted');
  assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key))[0].text, MEMORY_KEY), text);
  await page.setViewportSize({width: 360, height: 780});
  await button('個人弱點').click();
  await page.getByText('已分析 3 則 · 未發現錯誤 1 則').waitFor();
  assert.equal(await page.locator('.kc-stat meter').getAttribute('value'), '2');
  await page.locator('.dh-vocab').screenshot({ path: 'artifacts/coach-progress.png' });
  await button('智慧複習').click();
  await button('顯示答案').click();
  await button('忘記了').click();
  await page.getByText('本次複習完成').waitFor();
  await page.reload();
  await button('智慧複習').click();
  await page.getByText('本次複習完成').waitFor();
  await page.getByText('忘記 1 次 · 有點難 0 次').waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('個人弱點').click();
  holdNext = true;
  await button('AI 糾錯').first().click();
  await waitFor(() => release);
  page.once('dialog', d => d.accept());
  await button('清除糾錯統計').click();
  release();
  await page.locator('.kc-edit').waitFor();
  assert.equal(await page.locator('.kc-stat').count(), 0, 'late result repopulated cleared stats');
  assert.equal(await page.evaluate(() => localStorage.getItem('luna.korean-coach.checks.v1')), '[]');
  assert.deepEqual(errors, []);
  console.log('PASS: Coach across modes, accepted turns, live mic isolation, hover, retry, stats, FSRS, reload');
} finally {
  await browser.close();
}
