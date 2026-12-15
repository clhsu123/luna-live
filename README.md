# Luna Live

Luna B opens at `/` and `/companion`. Its muted video clips play locally.
OpenAI provides live speech, text, transcription, Korean coaching, translations,
dictionary lookup and replay for all three conversation modes. Anam is an
optional video renderer at `/anam` and `/digital`. It receives the OpenAI audio
stream only when the user starts a session there.

## Quick start

1. Install Node.js 22 and run `npm ci`.
2. Copy `.env.example` to `.env`. Set a unique `APP_PASSWORD` and a server-only
   `OPENAI_API_KEY` with access to Realtime, transcription, Chat Completions
   and Speech. Luna B needs no other provider credential.
3. Run `npm run dev`. Open http://127.0.0.1:5173 and sign in as `luna`.
   The Vite server proxies `/api` to Express on port 8787. If the browser
   origin changes, set `APP_ORIGIN` to match it exactly.
4. Choose a mode and press **開始對話**. Allow microphone access, then speak
   or send text. End the session before switching modes.

## OpenAI audio and API usage

- `server/digital-human.mjs` streams 24 kHz mono PCM16 and transcript events
  over the OpenAI Realtime WebSocket. `OPENAI_REALTIME_MODEL` overrides the
  default `gpt-realtime`. Input transcription uses `gpt-4o-mini-transcribe`.
  The older WebRTC endpoint also uses the same server credential.
- Whole-reply replay, slow playback and shadowing examples send the chosen
  text to OpenAI `POST /v1/audio/speech` with `gpt-4o-mini-tts`. Both Realtime
  and replay use the `marin` voice. Replay generates new audio, so phrasing
  and timing can differ from the live audio.
- The server ignores old xAI credentials, voice settings and provider switches.
  Missing OpenAI credentials disable AI requests. No backup provider is used.
  Local vocabulary, review and personal progress remain available without a key.
- Calls incur OpenAI usage charges. Anam video sessions may incur separate
  charges. Keep secrets out of the frontend, version control and logs.
- `GET /api/health` reports `aiProvider` and `speechProvider` as `openai`.
  The `configured` flag only checks for a non-placeholder key. Verify model
  access, quota, audio quality and latency with an authorized live session.

[Realtime](https://developers.openai.com/api/docs/guides/realtime-conversations)
· [Speech](https://developers.openai.com/api/docs/guides/text-to-speech)
· [Pricing](https://platform.openai.com/pricing/)

## Cloud deployment: Render (private MVP)

This edition includes `render.yaml` and `npm start` for Render.

1. Upload all project contents to a **private GitHub repository** (do not upload `.env` or `node_modules`).
2. In Render: New > Web Service > connect GitHub repo; runtime Node; build command `npm install && npm run build`; start command `npm start`.
3. Environment: `NODE_VERSION=22`, `OPENAI_API_KEY=<your key>`, `OPENAI_REALTIME_MODEL=gpt-realtime-2.1-mini`, `APP_PASSWORD=<strong unique password>`, `NODE_ENV=production`. Do **not** commit secrets.
4. After deployment browse to the given HTTPS `onrender.com` URL. In browser's login dialog, username is `luna`, password is your `APP_PASSWORD`.
5. Verify `/api/health` shows `configured:true`, grant microphone access and test.

Use the built-in session login over HTTPS. The Basic authentication path is
retained for existing clients. This private app has no per-user spending limits.
On Render, the default service URL supplies the origin through
`RENDER_EXTERNAL_URL`. For a custom domain set `APP_ORIGIN` explicitly.

## Shared memory

Both interfaces use one browser-local transcript store (`luna.shared-memory.v1`),
independent of appearance and conversation mode. Up to 100 entries / 60,000 characters
are retained; each entry is capped at 4,000 characters. On a new connection the newest
40 entries / 16,000 characters are replayed as user/assistant conversation items, without
triggering a response. Memory is not synchronized between devices or browser profiles.
The **清除對話記憶** action ends the current connection and clears the local store.
Clearing browser data also removes memory. No transcript is written to this public repo.

See **Reproduce the checks** below for browser and server tests.

## Selectable speech turns

The current Anam, portrait and companion interfaces offer **說話方式** before
connecting. The preference is kept in this browser (`luna.turn-mode.v1`). Existing
users default to **按鈕控制**: press 開始說話, pause as needed, then 我說完了.
**自然對話** streams microphone audio after the explicit 開始對話 action; provider
VAD detects speech and pauses, commits the turn and requests one reply. Speaking
again interrupts queued playback and the live response. There is no
per-utterance button in this mode. 靜音 suspends microphone sending and discards
uncommitted audio; 結束對話 stops the microphone and session. Switching turn mode
requires ending the current session. Headphones reduce echo-triggered interruptions.

OpenAI uses nested `audio.input.turn_detection` server VAD with 800 ms silence,
300 ms prefix padding and automatic response/interruption. The bridge leaves
turn commits, response creation and cancellation to OpenAI in automatic mode.

Manual text messages still explicitly request a response. During an active VAD
utterance or its pending automatic reply, typed sends are rejected nonfatally; the
draft remains in the input and history is updated only after server acceptance. The 45-second idle disconnect is removed; Anam sessions still end at ten minutes.
End the conversation explicitly when finished. Connected silent sessions can consume provider minutes.

Mocked bridge tests cover automatic input, transcript retention, interruption,
mute and resume, stale responses and close cleanup. Validate real microphone
timing and echo on target devices. See the [OpenAI VAD guide](https://developers.openai.com/api/docs/guides/realtime-vad).

## Anam 人像串接（/anam）

Anam receives 24 kHz mono PCM16 from OpenAI and returns synchronized video.
Only this optional mode needs Anam credentials. The legacy LiveAvatar backend
is outside both selectable modes.

在 Render 的既有服務 Environment 新增（不要把 key 放進 GitHub 或前端）：

- `ANAM_API_KEY`：Anam Lab → API Keys。
- `ANAM_AVATAR_ID`：在 Anam 上傳 Luna 黑白 OL 圖片後取得的 avatar ID；只對應 `luna-office`，不會假裝其他照片已動畫化。
- `ANAM_AVATAR_MODEL`：選填，預設 `cara-4`，需與帳號內 avatar 相容。
- `ANAM_AVATAR_MAP`：選填 JSON，如 `{"luna-office":"avatar-id-1","19-evening":"avatar-id-2"}`；有效角色鍵與 public/characters 檔名一致（不含副檔名）。對應優先於 ANAM_AVATAR_ID。

保留原有 `OPENAI_API_KEY`、`OPENAI_REALTIME_MODEL`、`APP_PASSWORD`、`APP_ORIGIN`。儲存後部署，打開 `/anam`。沒有設定角色時會停用開始按鈕。更換動態角色先結束連線；所有角色沿用同瀏覽器共享記憶。

每次 Anam 最多 600 秒，不再因閒置 45 秒自動結束；不自動重連。方案用量以 Anam 帳戶為準，本地限時不等於費用上限。請在 Anam 設定支出上限。Session token 使用 `sessionOptions.dataRetention` 關閉錄影與逐字稿保存，不等同 Enterprise Zero Data Retention。

驗收：先確認真正影片出現，再說一句中文，按「我說完了」，確認嘴型和聲音同步；測試短句、連續兩輪、打斷、文字訊息、切換已設定角色、重連帶入記憶和結束後不再播放。程式測試無法取代具有效 key 與 avatar 的真實 WebRTC 驗收。

The shared browser history is supplied to OpenAI as conversation context.
It is independent of ChatGPT account memory and remains local to each profile.

## Persistent trilingual Luna persona

`shared/companion-prompt.mjs` is the version-controlled source for all three
language styles and all conversation modes. Korean is the no-cue default; Luna
mirrors Chinese (Traditional/Taiwan) or English input. Teaching comes first,
flirting remains playful and non-explicit, and customer-facing examples stay
professional. Hanja annotations are requested for written teaching material;
realtime speech transcripts may remain verbatim without separate annotations.
These persona rules persist across sessions, independently of browser-local memory.


## Archived appearances

The original wardrobe picker and 20 sprite animations are retired. Historical
validation and asset provenance are preserved in [PR-4-VALIDATION.md](PR-4-VALIDATION.md)
and [the motion notes](public/wardrobe/motion/README.md). Use the deployment
and API settings above for the current application.

The three 24fps loops are derived from user-supplied B videos. Per-frame mouth
positions were computed offline using MediaPipe 0.10.21's CPU face landmarker;
the model and Python dependencies are not shipped to browsers. WebGL is required
for the talking effect. The source clips have different poses/clothing states;
short blended transitions cannot guarantee cinematic continuity. Real mobile
playback and perceived naturalness require visual acceptance.

## Private user background

Optionally set `LUNA_USER_CONTEXT` in Render's server environment to a reviewed
plain-text personal summary (maximum 8,000 characters). Never commit its value.
The Anam/portrait/companion bridge sends it once per new conversation as user-role
background before recent browser history, without generating a reply. Current
messages/corrections take precedence. The status API and logs do not expose it.
This single-user deployment shares that profile with anyone who can log in.
OpenAI receives it and synthesized replies may also
contain relevant details. It is not a complete ChatGPT memory export or ongoing
synchronization. Clear the environment value and redeploy to stop injecting it;
this does not erase browser history or provider-retained data. Existing calls
must be ended and restarted after an update.

## Current appearance navigation

Luna B is the default and Anam is selectable. The 20-style page and four-face/eight-outfit picker are retired from the active UI; old `/portraits` bookmarks redirect to `/anam`. Anam selects the configured `luna-office` mapping (or the first configured mapping), ignoring old wardrobe preferences. Archived assets remain for rollback; companion audio and controls are retained.

## Luna generated-video prototype (/prototype/)

Authenticated, isolated preview of a single user-authorized generated adult Luna
sample. Native controls play the original generated audio and video together;
there is no autoplay, loop, API request, microphone session or separate TTS.
Anam and Luna B remain available. Source: grok-imagine-video-1.5 with an AI-created
Luna first frame and requested Eve voice; 6 seconds, 720x1280, 24 fps. Observed
completion latency was approximately 45.2 seconds, not realtime. The exact spoken
content and phoneme alignment remain unverified. Framing is wider and blinking
more frequent than desired. No personal context or credentials are in this asset.

The `/companion` visual now shows the same generated anime Luna as `/prototype/`.
The six-second sample plays muted once and remains on its final frame; chat/TTS
continues separately. It does not provide live lip sync. Archived B loops and mouth
tracks remain in the repo for history, but are not used by the active companion view.

The companion prototype now applies a very small idle breathing motion after the
finite video ends. When the existing PCM playback reports audible output, an
approximate mouth opening appears over the still character and closes during
silence. This is amplitude-based animation, not phoneme alignment or an accepted
natural live avatar. It requires visual review with a real response before release.

The current `/companion` visual uses an approximately 30-second, two-junction
pre-generated Luna motion demonstration. Its source clips show natural native
mouth motion for their pre-written lines. The browser's fixed-position fake-mouth
layer and CSS image scaling have been removed. The clip is muted in live
conversation to avoid conflicting with the independent voice reply. A six-second generated bridge moves the character from the old ending pose back to the original opening pose. The resulting 36.5-second muted clip loops during the companion session; there may still be small motion discontinuities. `/prototype/` offers the original clip with its
native audio for review. Neither route supplies live lip sync.

## Speaking motion and Korean sentence translations

The companion switches from the muted listening clip to a separate muted,
generated speaking clip while actual response audio is playing, then returns to
listening. It is approximate visual speech, not phoneme-accurate lip sync; OpenAI
Realtime supplies the audible voice. The speaking clip never contributes audio.

In Korean practice, completed assistant transcripts are split at sentence
punctuation. Each Korean sentence receives its own Traditional Chinese
translation below it. The authenticated backend sends only those Korean
sentences to OpenAI `gpt-4o-mini` (or `KOREAN_TRANSLATION_MODEL`) and validates
one translation per sentence. A failed translation is shown as unavailable,
not fabricated. The request uses the existing `OPENAI_API_KEY`; no key is sent
to the browser. Streaming text displays while translations are pending.

## Korean Coach 2.0

On both Anam and Luna B, the coach works in companion, Korean practice and
business mode. The **自動糾錯** switch is on by default and can be turned off
without stopping the session. The setting is local to this browser. When a
message contains Hangul, the browser sends the current mode and the entire
accepted text or final speech transcript, including any mixed-language text,
to the authenticated `POST /api/korean/coach` endpoint. It uses OpenAI
`KOREAN_TRANSLATION_MODEL` (default `gpt-4o-mini`) with the existing
`OPENAI_API_KEY`. Each correction is an additional billable request. Set `APP_ORIGIN` to the browser's exact
origin without a trailing slash, or use Render's `RENDER_EXTERNAL_URL`.

- The original turn stays in conversation memory. AI edits, reasons, everyday
  Korean and business honorifics appear separately. Suggestions disappear on
  reload. Click **AI 糾錯** to analyze a saved turn in the current mode. Old
  turns are never automatically submitted for correction. A failed check
  offers retry and does not affect progress or block conversation.
- Hover, focus or tap a Korean word in a turn or suggestion for a contextual
  gloss, grammar and Hanja breakdown when available. AI language analysis
  can be wrong. **加入單字庫** saves the word and up to 400 characters of context.
- **慢速 0.75×** plays one sentence through the OpenAI speech endpoint
  using the same server key. The browser adjusts the playback
  rate and caches up to eight small clips in memory. The original whole-reply
  control remains available. Coach inputs are limited to 4,000 characters
  and individual TTS requests to 2,000. Per-minute limits per IP are 20 for
  correction, 20 for lookup and 8 for replay.
- In **跟讀**, choose 0.75× or 1×, play the model, record up to 30 seconds,
  then listen back or compare the two recordings in order. Recording requires
  HTTPS or localhost, microphone permission and MediaRecorder. The learner's
  practice audio stays in memory and is discarded on close or tab hide.
  No pronunciation score is inferred. Live microphone forwarding pauses
  during sentence practice and while the tab is hidden. Closing the dialog
  normally restores the prior mute setting. Interrupted shadowing leaves
  hands-free input muted until manually re-enabled.
- **智慧複習** uses FSRS-6 via `ts-fsrs`. Due cards precede new ones. Reveal
  the answer and choose one of four ratings to schedule the next review.
  Existing words start as new cards and retain their quiz counts. The
  original **單字測驗** changes counts independently of FSRS scheduling.
  The **易忘單字** list uses misses, lapses and hard ratings.
- **個人弱點** tracks the last 100 checked message IDs and categories in
  localStorage. Each category counts once per message. Optional phrasing
  alternatives do not count as mistakes. The most frequent category gets
  a practice tip. **清除糾錯統計** resets these statistics separately from
  conversation memory and the vocabulary bank. Clearing conversation memory
  retains saved vocabulary examples, review schedules and category counts.
  Data is local to the browser profile, shared by anyone using that profile.

### Reproduce the checks

Use Node 22, a local Chromium installation or Playwright's Chromium, and a
free localhost port 18788. The browser harness serves the production build
with test-only login credentials and no provider keys. It exercises real
browser audio APIs with synthetic inputs and mocks provider calls.

```sh
npm ci --ignore-scripts
npm run build
npm test
# Set CHROMIUM_PATH to the browser executable if using system Chromium.
node tests/run-wardrobe-browser.mjs
```

Before release, check correction quality, speech intelligibility and echo
isolation with the configured providers and a physical microphone on the
intended desktop and mobile browsers.
