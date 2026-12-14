import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { MEMORY_KEY } from '../shared/memory.mjs';

// Run via tests/run-wardrobe-browser.mjs. Exercise real Chromium recording,
// decoding and playback locally, with a fake input device and no paid calls.
const origin = 'http://localhost:18788';
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  page.setDefaultTimeout(6000);
  const sentence = '안녕하세요.';
  const login = await page.request.post(origin + '/login', {
    headers: { Origin: origin }, form: { username: 'luna', password: 'local-ui-test' },
  });
  assert(login.ok());
  const errors = [], posts = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'POST') posts.push([url.pathname, req.postData()]);
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/portrait/status') return route.fulfill({ json: { configured: false } });
    if (url.pathname === '/api/replay-tts') return route.fulfill({
      json: { audio: Buffer.alloc(24000).toString('base64'), duration: 0.5 },
    });
    return req.method() === 'GET' ? route.continue() : route.abort();
  });
  await page.addInitScript(({ key, sentence }) => {
    localStorage.setItem(key, JSON.stringify([{ id: 'reply', role: 'assistant', text: sentence + ' 반가워요!' }]));
    window.tracks = [];
    window.finishedRates = [];
    window.playingRates = [];
    const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (window.deny) throw new DOMException('denied', 'NotAllowedError');
      const stream = await capture(constraints);
      window.tracks.push(...stream.getAudioTracks());
      if (window.defer) await new Promise(resolve => { window.grant = resolve; });
      return stream;
    };
    const play = HTMLAudioElement.prototype.play;
    HTMLAudioElement.prototype.play = function () {
      this.addEventListener('playing', () => window.playingRates.push(this.playbackRate), { once: true });
      // Observe the outgoing clip before the app's onended handler can load
      // the learner recording on the same element at a different speed.
      this.addEventListener('ended', () => window.finishedRates.push(this.playbackRate), { capture: true, once: true });
      return play.call(this);
    };
  }, { key: MEMORY_KEY, sentence });
  await page.goto(origin + '/companion');
  const dialog = page.getByRole('dialog', { name: 'Shadowing 跟讀' });
  const button = name => dialog.getByRole('button', { name, exact: true });
  const open = () => page.getByRole('button', { name: '跟讀', exact: true }).first().click();
  const released = count => page.waitForFunction(n => window.tracks.length === n &&
    window.tracks.every(track => track.readyState === 'ended'), count);

  await open();
  await dialog.getByText(sentence, { exact: true }).waitFor();
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  await button('原速 1×').click();
  await button('播放示範').click();
  await page.waitForFunction(() => window.finishedRates.length === 1);
  assert.equal(await page.evaluate(() => window.tracks.length), 0);
  await button('慢速 0.75×').click();
  await button('開始錄音').click();
  await button('停止錄音').waitFor();
  assert(await button('播放示範').isDisabled());
  await page.waitForTimeout(550); // Allow the native encoder to receive samples.
  await button('停止錄音').click();
  await released(1);
  await button('回放錄音').click();
  await page.waitForFunction(() => window.finishedRates.length === 2);
  await button('對照播放').click();
  await page.waitForFunction(() => window.finishedRates.length === 4);
  assert.deepEqual(await page.evaluate(() => window.playingRates), [1, 1, 0.75, 1]);
  assert.deepEqual(await page.evaluate(() => window.finishedRates), [1, 1, 0.75, 1]);

  await page.clock.install();
  await button('重新錄音').click();
  await button('停止錄音').waitFor();
  await page.clock.fastForward(31_000);
  await released(2);
  await button('重新錄音').click();
  await button('停止錄音').waitFor();
  await page.keyboard.press('Escape');
  await released(3);
  await open();
  assert.equal(await button('回放錄音').count(), 0, 'recording survived dialog close');
  await page.evaluate(() => { window.deny = true; });
  await button('開始錄音').click();
  await dialog.getByRole('alert').filter({ hasText: '請在網站設定中允許麥克風' }).waitFor();
  await page.evaluate(() => { window.deny = false; window.defer = true; });
  await button('開始錄音').click();
  await page.waitForFunction(() => Boolean(window.grant));
  await button('關閉跟讀').click();
  await page.evaluate(() => window.grant());
  await released(4);
  await page.evaluate(() => { window.MediaRecorder = undefined; });
  await open();
  await dialog.getByText(/錄音需要支援 MediaRecorder/).waitFor();
  assert(await button('開始錄音').isDisabled());
  assert(await button('播放示範').isEnabled(), 'playback must work without recording support');
  assert.deepEqual(posts, [['/api/replay-tts', JSON.stringify({ text: sentence })]], 'only model text may leave the browser');
  assert.deepEqual(errors, []);
  console.log('PASS: Shadowing playback, microphone isolation, timed stop, late permission and cleanup');
} finally {
  await browser.close();
}
