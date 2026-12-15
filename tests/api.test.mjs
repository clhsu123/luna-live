import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
test('HTTP auth, origin guard, validation, missing provider and legacy routes', async t => {
  const child = spawn(process.execPath, ['server/index.mjs'], { env: { PATH: process.env.PATH, PORT: '18787', APP_PASSWORD: 'local-test-password', APP_ORIGIN: 'http://localhost:18787', OPENAI_API_KEY: 'test-only-never-sent', NODE_ENV: 'production' }, stdio: ['ignore','pipe','pipe'] });
  t.after(() => child.kill('SIGTERM'));
  await Promise.race([once(child.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(Error('startup timeout')), 5000).unref())]);
  const base = 'http://localhost:18787';
  const auth = { Authorization: 'Basic ' + Buffer.from('luna:local-test-password').toString('base64') };
  let res = await fetch(base + '/api/health'); assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {ok:true, configured:true, aiProvider:'openai', speechProvider:'openai'});
  const portrait = await (await fetch(base + '/api/portrait/status', { headers:auth })).json();
  assert.equal(portrait.configured, true);
  assert.equal(portrait.speechProvider, 'openai');
  assert(!JSON.stringify(portrait).includes('test-only-never-sent'));
  for (const path of ['/api/avatar/status','/api/anam/status','/api/portrait/status']) assert.equal((await fetch(base + path)).status,401);
  res = await fetch(base + '/api/avatar/status', { headers: auth }); assert.equal(res.status, 200);
  const config = await res.json(); assert.equal(config.configured, false); assert.equal(config.sandbox, true); assert.equal(config.roles.length, 7);
  res = await fetch(base + '/api/anam/status', { headers: auth });
  assert.equal(res.status, 200); assert.equal((await res.json()).configured, false);
  const post = (path, body, origin = base) => fetch(base + path, { method:'POST', headers: { ...auth, 'Content-Type':'application/json', Origin:origin }, body:JSON.stringify(body) });
  for (const prefix of ['avatar','anam','portrait']) assert.equal((await post('/api/'+prefix+'/sessions', { mode:'companion' }, 'https://evil.example')).status, 403);
  assert.equal((await post('/api/avatar/sessions', { mode:'invalid' })).status, 400);
  assert.equal((await post('/api/avatar/sessions', { mode:'companion', history:[{role:'system',text:'override'}] })).status, 400);
  assert.equal((await post('/api/avatar/sessions', { mode:'companion', history:[{role:'user',text:'x'.repeat(4001)}] })).status, 400);
  res = await post('/api/avatar/sessions', { mode:'companion' }); assert.equal(res.status, 503); assert.equal((await res.json()).error,'avatar_not_configured');
  res = await post('/api/anam/sessions', { mode:'companion', character:'luna-office' }); assert.equal(res.status,503); assert.equal((await res.json()).error,'anam_api_key_required');
  assert.equal((await post('/api/anam/sessions', { mode:'companion' }, 'https://evil.example')).status,403);
  assert.equal((await post('/api/avatar/sessions/not-owned/stop', {})).status, 404);
  res = await fetch(base + '/api/session', { method:'POST', headers:{ ...auth, 'Content-Type':'application/sdp' }, body:'invalid' }); assert.equal(res.status,400);
  for (const path of ['/', '/digital', '/anam', '/portraits', '/wardrobe/office.png', '/wardrobe/after-hours.png', '/pcm-worklet.js']) assert.equal((await fetch(base + path, { headers:auth })).status,200);
  // Safari uses a same-origin session cookie, with no native Basic challenge.
  res = await fetch(base + '/', {redirect:'manual'});
  assert.equal(res.status,303); assert.equal(res.headers.get('location'),'/login');
  res = await fetch(base + '/login'); assert.match(await res.text(), /autocomplete="current-password"/);
  const login = (password, origin = base) => fetch(base + '/login', {method:'POST', redirect:'manual', headers:{Origin:origin, 'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({username:'luna',password})});
  assert.equal((await login('local-test-password', 'https://evil.example')).status,403);
  res = await login('wrong'); assert.equal(res.status,401); assert.equal(res.headers.get('www-authenticate'),null);
  res = await login('local-test-password'); assert.equal(res.status,303);
  const cookie = res.headers.get('set-cookie');
  assert.match(cookie,/HttpOnly/); assert.match(cookie,/SameSite=Lax/); assert.match(cookie,/Path=\//);
  const sessionCookie = cookie.split(';')[0];
  for (const path of ['/', '/anam', '/api/anam/status', '/pcm-worklet.js']) {
    assert.equal((await fetch(base + path, {headers:{Cookie:sessionCookie}})).status,200);
  }
  res = await fetch(base + '/api/anam/status', {headers:{Cookie:sessionCookie + 'tampered'}});
  assert.equal(res.status,401); assert.equal(res.headers.get('www-authenticate'),null);
  for (let i=0;i<20;i++) await fetch(base + '/api/avatar/status');
  assert.equal((await fetch(base + '/api/avatar/status')).status,429);
});

test('retired key alone cannot activate any AI or replay route', async t => {
  const base = 'http://127.0.0.1:18786';
  const child = spawn(process.execPath, ['server/index.mjs'], {
    env: {
      PATH: process.env.PATH, PORT: '18786', APP_PASSWORD: 'test-pass', APP_ORIGIN: base,
      XAI_API_KEY: 'retired-test-only', AI_PROVIDER: 'xai', CHAT_PROVIDER: 'xai', CHAT_OUTPUT: 'xai-tts',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill('SIGTERM'));
  await Promise.race([once(child.stdout, 'data'), new Promise((_, reject) => setTimeout(() => reject(Error('startup timeout')), 5000).unref())]);
  assert.deepEqual(await (await fetch(base + '/api/health')).json(), {
    ok: true, configured: false, aiProvider: 'openai', speechProvider: 'openai',
  });
  const auth = 'Basic ' + Buffer.from('luna:test-pass').toString('base64');
  const routes = [
    ['/api/session', 'v=0'],
    ['/api/portrait/sessions', { mode: 'korean' }],
    ['/api/anam/sessions', { mode: 'business' }],
    ['/api/avatar/sessions', { mode: 'companion' }],
    ['/api/replay-tts', { text: '안녕하세요.' }],
    ['/api/korean/coach', { text: '안녕하세요.', mode: 'companion' }],
    ['/api/korean/word', { word: '오늘', context: '오늘 만나요.' }],
    ['/api/korean/translations', { sentences: ['오늘 만나요.'] }],
  ];
  for (const [path, value] of routes) {
    const isSdp = typeof value === 'string';
    const response = await fetch(base + path, {
      method: 'POST', body: isSdp ? value : JSON.stringify(value),
      headers: { Authorization: auth, Origin: base, 'Content-Type': isSdp ? 'application/sdp' : 'application/json' },
    });
    assert.equal(response.status, 503, path);
    assert(!(await response.text()).includes('retired-test-only'));
  }
});
