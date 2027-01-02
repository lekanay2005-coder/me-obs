# LumaCast Studio

An AI-powered live production studio for churches, event teams, broadcasters, podcasters and creators.
One workspace combines an audio engine, an AI Audio Engineer, OBS-style video scenes, live captions,
a Bible scripture library, local recording, a multi-destination streaming manager and podcast production.

> **Status: working browser-based studio, with local and cloud workspace modes. Not a finished native desktop or mobile product.**
> Read [Status and limits](#status-and-limits) before an event. Everything listed there is deliberate and
> labelled in the user interface.

![Produce tab](docs/screenshots/produce.png)
![Bible tab](docs/screenshots/bible.png)

## Quick start

### Responsive studio and device sync

Android and macOS packaging projects are included. See [Native builds](docs/NATIVE_BUILDS.md)
for local commands, the GitHub Actions workflow and current limitations. Native installers
require the platform toolchains and have not been verified on physical devices.

The studio has a warm, responsive console with expandable desktop navigation and a bottom
navigation bar on phones. The production build includes a web-app manifest and offline shell.
Serve `apps/studio/dist` over HTTPS to use **Install options** on Android or Mac. This produces
an installable web app, and does not produce an APK or macOS `.dmg` installer.

For shared testing, deploy the existing Cloudflare API and open **Team & Events → Cloud mode**
on both devices using the same workspace. Workspace and event data refresh every 15 seconds
while the app is visible. To share a scene layout, publish an event's **text scenes** from
the desktop, then select **Sync text scenes** on the other device. This explicit action refreshes
the shared text layers and retains locally attached media. Cameras, device selections, video,
recordings and live output remain local. Sync does not start devices or broadcasts.

Native installers, hosted deployment and real two-device testing require additional build and
hosting environments. No public download URLs are included in this source tree.

```bash
npm install
npm run dev          # http://localhost:3000  (also works on the chat preview URL)
npm test             # studio + packages: 95 tests, API: 8 tests (103 total)
npm run build        # typecheck + production bundle of the studio
npm run typecheck    # packages + studio + API
npm run api:dry-run  # bundle-check the Cloudflare Worker
npm run api:smoke    # run the Worker locally with D1 and check auth, me, workspaces, invites, roles, member removal, devices, events, audit log
```

Requirements: Node 20+ (tested on Node 24), a Chromium-based browser for the studio.
Microphone, camera and screen capture need `localhost` or HTTPS and a user permission prompt.
The **Start test signal** button runs a generated tone mix so every audio feature can be tried
without hardware. The captions tab has a clearly labelled **simulated transcript** for trying the
caption overlay and export without a microphone.

For a hosted dev preview, Vite accepts one hostname per run in
`__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS` (Vite 7.3.8 does not split a comma list). `server.allowedHosts`
is `[]` in `vite.config.ts`, so only localhost and that per-process hostname are allowed.

## Status and limits

### Implemented and checked

"Checked" means: unit tests, a typecheck/build, or an interaction I ran in the browser against the
dev server. It does not mean physical hardware was tested.

| Area | What exists | How it was checked |
|---|---|---|
| Audio engine | Device list, input select, 48 kHz Web Audio graph, stereo/multichannel split (up to profile limit), per-channel HPF/LPF, 5-band EQ, gate, compressor, make-up, fader, pan, mute, solo, master limiter + soft-clip ceiling, compiler-based safety, monitoring switch, L/R meters with peak hold and clip latch | Browser run with test signal (meters near −1 dBFS, no false clip); processing code typechecked; not tested with a real microphone |
| AI Audio Engineer | Real FFT analysis worklet (7 bands, centroid, flatness, dominant peak, noise floor, clip count), 11 rules, Assistant mode, Automatic Engineer mode with bounded gradual changes, bypass, undo last / undo all, change history, reset baseline, explicit limits | 24 unit tests for rules/limits + browser run: findings shown, auto mode produced rate-limited changes and history |
| Video production | Scenes (create, rename, duplicate, delete, 5 defaults), sources (camera, screen, image, video file, text overlay, browser placeholder), preview canvas, program canvas, cut/fade transitions, source geometry/opacity/fit | Browser run: take to program, program canvas pixels drawn; scene edit ops unit-tested |
| Local recording | Final stereo mix, original input, per-channel mono, program video (WebM), recording health (elapsed/bytes/error), event-based file names, IndexedDB library, download/delete, storage meter | Browser run: recorded 3 s mix, saved 55.9 KB and appeared in the library; file naming unit-tested |
| Streaming manager | Up to 12 destinations (YouTube, Facebook, TikTok, Instagram, Twitch, LinkedIn, X, custom RTMP/RTMPS, custom WHIP), independent status/bitrate/retry/restart/stop, per-destination isolation, masked keys, bandwidth summary | Browser run: one simulated destination live while an RTMP destination with a missing key went to error; state logic unit-tested |
| WHIP transport | Real WebRTC-HTTP ingestion (offer POST, SDP answer, Location DELETE, `getStats` bitrate) | Code typechecked and bundled; **not tested against a real WHIP relay** |
| Test transport | Labelled simulation that reports target bitrate and sends nothing | Browser run: badge SIMULATED and count "1 (1 simulated)" |
| Podcast | Independent bus gain + recorder, markers (6 presets + custom), episode list, title/notes/artwork, trim, enhance chain, loudness normalisation (BS.1770-style LUFS), WAV export, metadata/chapters publish package, download original | Browser run: recorded episode with marker, rendered 4.7 s WAV to −16.0 LUFS, downloads enabled |
| Live captions (new) | Yoruba and Nigerian Pidgin only; verbatim and translate modes; browser speech engine, HTTP endpoint (local or remote) and a clearly labelled simulated transcript; interim captions that update and close after a 1.5 s pause; timestamps; manual correction; confidence and status labels; style controls (font, lines, colour, background, position, alignment, speaker); overlay on preview and program canvases (so it is recorded and streamed with video); SRT and WebVTT export; persists the last 200 captions | 13 unit tests for the queue, timing, splitting and export; browser run with the simulated source: Yoruba and Pidgin captions appeared, program canvas drew the caption, manual correction was saved and exported in a valid WebVTT file, translate mode marked captions NOT TRANSLATED. **Not tested with real Yoruba or Pidgin speech.** Browser speech engine and HTTP adapter were not tested with a live provider |
| Bible Scripture Library (new) | Bundled offline public-domain translations (World English Bible, King James Version; 66 books each, 31,098 / 31,102 verses); 4 optional online public-domain translations (ASV, BBE, BSB, Darby) loaded one chapter at a time from bible-api.com; reference parser (`John 3:16`, `Ps 23:1`, `1 John 2:3-5`, `I Corinthians 13:4`, `Isaiah 53:5`, `John 3`, `John`); keyword search in loaded translations; full chapter view and verse checkboxes; translation comparison; favourites; recent searches; event verse list; lower-third and full-screen overlays with heading, verse numbers, translation label, colours, font size, alignment and fade in/out; preview → take live → fade out workflow; JSON import of authorised datasets stored in IndexedDB for offline use | 16 unit tests for parsing, validation, passages, alignment and search; browser run: loaded WEB/KJV, compared translations, searched “Psalms 23” and keyword “shepherd”, selected a verse, saved favourites and event list, previewed and took the verse live (program canvas accent pixels 0 → 10 606, then 0 after fade-out), imported a Yoruba test fixture, confirmed it persisted after reload, removed it and fell back to WEB |
| Workspace / team / events | Two modes in the Team & Events tab: **Local** (offline, this browser) and **Cloud** (sign-in, workspace sync). First creator is Studio Owner; 7 roles with a permission table; invitations with expiring codes and secure links; accept by code or invite link (`?invite=CODE`); revoke; member role changes/removal (owner protected, devices revoked); device register/revoke; event scheduling with scenes/AI/recording/podcast, caption language/mode and saved scripture references, phase and "Load settings". In cloud mode every change goes to the API and the server enforces the role rules; the UI also follows the roles returned by the server | 20 logic unit tests + 7 cloud client and mapping tests; browser run against a **mock** API (sign-in, workspace sync, role gating, invitations) — see limits |
| Performance profiles | Lite / Standard / Studio Pro chosen from cores + memory, user override, persist to localStorage; controls canvas size/fps, AI interval, channel and camera limits | Unit-tested |
| Backend API | Cloudflare Worker + D1 schema: register/login (PBKDF2), hashed session tokens, workspaces, invitations (hashed codes, expiry, email match), member roles, device registration/revocation, events, audit log; CORS; now connected to the studio cloud mode | 8 unit tests for the pure rules; `npm run api:smoke` runs the Worker with `wrangler dev --local` against a local D1 database and passes 47 HTTP checks (register, login/logout, /api/me, workspace, invite, accept, role blocks, event save/update/delete, member role change and removal, device register/revoke, invitation revoke, audit log access); `wrangler deploy --dry-run` bundles cleanly; **not deployed; not tested against a remote D1 database** |

### Simulations and honest limits

- **Test signal** – the "Start test signal" source is generated audio, marked `TEST SIGNAL` everywhere.
- **Simulated transcript** – the captions demo source is scripted text, marked `SIMULATED transcript` in the
  status line and the source selector. No microphone is used and no speech is recognised. It does not fake
  translation; translate mode stays verbatim and is marked NOT TRANSLATED.
- **Streaming** – a browser cannot push RTMP. In this build:
  - `RTMP / RTMPS` destinations validate the URL and key, then report that RTMP needs the native relay and refuse to start. They never pretend to be live.
  - `WHIP endpoint` sends the program directly over WebRTC to a user-supplied relay (untested against a live relay).
  - `Test mode` is a simulation, sends nothing, and is marked `SIMULATED` in the header, the tab, the summary and the card.
- **No relay or desktop wrapper is included**, so no named platform (YouTube, Facebook, …) was actually broadcast to.
- **Audio capture is stereo in practice.** Browsers usually give a USB mixer such as the **Behringer XR18** as its main
  L/R pair. XR18 labels are detected and marked ★, but 18-channel capture needs the native engine (not built). The XR18
  has not been tested with real hardware.
- **AI Audio Engineer** is a measurement-driven rule engine, not a trained model. It cannot remove feedback with EQ
  (and says so) and never raises input gain or master volume by itself.
- **Source separation** (vocals / drums / bass / other) is **not implemented**. The Studio Pro profile only reserves the flag.
- **No local speech-recognition model is bundled and no RNNoise/DeepFilterNet/ONNX model is included.** Captions use
  the browser speech engine or an operator-supplied HTTP endpoint. Browser support for `yo-NG` is limited and there is
  no separate Pidgin locale (the browser engine uses `en-NG`). Recognition accuracy for Yoruba, Nigerian Pidgin,
  mixed-language speech, accents and noisy rooms has **not** been tested with real speech. Translation happens only
  when the HTTP provider returns a `translation` field; nothing is silently translated.
- **Bible data** – the bundled WEB and KJV files are public domain (KJV is not public domain in the United Kingdom).
  Their JSON structure comes from `thiagobodruk/bible`; the source text spacing has some artefacts from that dataset.
  Online translations need internet access and load one chapter at a time. **No Yoruba Bible is bundled** because no
  public-domain Yoruba text was confirmed. The owner must provide data they are allowed to use; the importer requires
  licence and source fields and stores the file only on this computer. This project grants no rights to Bible text.
- **Browser-only persistence**: recordings, episodes and imported Bible datasets live in this browser profile
  (IndexedDB); settings, captions (last 200), favourites and event lists live in localStorage. A closed tab cancels an
  active recording; no partial-file recovery exists. HTTP caption bearer tokens are held in memory only.
- **Workspace modes.** Local mode stays in this browser and works offline. Cloud mode needs a deployed API: enter its address
  in Team & Events → Workspace mode → Cloud mode. Without a reachable API the studio falls back to local mode. Not tested:
  a real deployment, a live D1 database, two accounts on different devices, email delivery of invitation links, QR codes,
  and event reminders. The browser check used a mock API. The cloud session token is kept in this browser's localStorage
  for the configured API address and removed on sign-out (unlike the caption HTTP token, which is memory-only).
- **Events never start microphones, cameras, captions listening or streaming.** "Load settings" only sets AI mode,
  caption language/mode, preview scene and input. Reminders and automatic device reconnection are not implemented.
- **Mobile app (React Native, Android/iOS, wireless phone cameras, remote control) is not built.** No mobile source exists yet.
- **Tauri/Rust native shell is not built.** Rust is not installed in this environment, so no untested Rust was added.
- **Spotify**: no public upload API is used or invented. The workflow is: render WAV → download WAV + artwork + JSON
  publish package → upload in Spotify for Creators or an RSS host. RSS feed generation is not built.

## Architecture

The browser capture engine exposes its active capabilities and supports per-strip capture-channel routing.
See [Audio engine development and hardware verification](docs/AUDIO_ENGINE.md) for the integration boundary,
browser limits and XR18 verification procedure. Native capture remains unimplemented.

```
apps/studio   React 19 + TypeScript + Vite browser studio (the production engine)
  src/audio/        AudioEngine (Web Audio graph), analysis + gate AudioWorklets in public/worklets
  src/ai/           analysis.ts (pure rules), engineer.ts (bounded correction state machine)
  src/video/        scenes.ts (pure), compositor.ts (canvas), media.ts (streams/images/video), overlays.ts (captions + scripture)
  src/captions/     speech.ts (Web Speech API, HTTP chunk endpoint, simulated transcript adapters)
  src/bible/        library.ts (bundled files, bible-api.com online chapters, import parsing)
  src/recording/    ClipRecorder (MediaRecorder), IndexedDB library
  src/streaming/    presets, state.ts (pure), transport.ts (WHIP + simulated), manager.ts (isolation/retries)
  src/podcast/      podcast.ts (pure model), process.ts (OfflineAudioContext render, LUFS, WAV)
  src/workspace/    logic.ts (roles, permissions, invitations, devices, events — pure)
  src/studio/       Studio service (orchestrator) + typed state; UI subscribes via useSyncExternalStore
  src/components/   Produce, Audio, AI Engineer, Stream, Record, Podcast, Captions, Bible, Team & Events
  public/bible/     web.json, kjv.json (bundled public-domain datasets)
packages/captions   Pure caption queue, timing, style types and SRT/WebVTT export (@lumacast/captions)
packages/bible      Pure reference parser, dataset validation, passages, alignment and search (@lumacast/bible)
apps/api            Cloudflare Worker + D1 (auth, RBAC, invitations, devices, events, audit) — source only
scripts/            fetch-public-domain-bibles.py rebuilds the bundled Bible datasets
```

Signal flow: `source → raw analyser → input gain → channel split → [HPF → LPF → EQ → gate → compressor → make-up →
fader → pan] per channel → master sum → limiter → soft clip (−1 dBFS ceiling) → master analyser → master gain →
monitor / recording taps / podcast bus / per-destination streaming taps`.

Video flow: `scene sources → compositor → scripture overlay → caption overlay → preview or program canvas →
program recording / streaming taps`.

The UI is separated from the engines; the Studio service is the only place that wires them together.
Audio, AI, scenes, captions, Bible data and local recording never call the network except the optional HTTP
speech endpoint and online Bible provider that the operator chooses.

### AI rules

Clipping, possible feedback (alert only, no automatic EQ), rumble (HPF), excessive/weak bass, muddy midrange,
harsh treble, weak vocal presence, poor clarity, elevated noise (gate threshold), uneven loudness (compressor ratio).

Automatic limits (see `src/ai/engineer.ts`): input gain only down, max 12 dB below baseline, 1 dB steps; EQ max ±6 dB,
0.5 dB steps; HPF 40–140 Hz; gate threshold −80…−15 dB; compressor ratio 1.5–6; per-kind intervals 1.5–2.5 s;
400 ms global cooldown; one change per analysis frame. Every change is recorded and undoable.

### Live captions

1. Open the **Captions** tab, choose **Yoruba** or **Nigerian Pidgin**, and choose verbatim or translate mode.
2. Choose a recognition source:
   - **Browser speech engine** – Web Speech API (`yo-NG` for Yoruba, `en-NG` for Pidgin). Chrome/Edge might use
     a cloud speech service internally; this project does not control that. No audio passes through studio code.
   - **Local or remote HTTP endpoint** – the browser records a complete 3-second WebM/Opus chunk and POSTs it.
     Request headers: `X-Lumacast-Language` (`yo`/`pcm`), `X-Lumacast-Mode` (`verbatim`/`translate`),
     optional `Authorization: Bearer <token>` (held in memory only). Response JSON:
     `{ "text": "…", "final": true, "confidence": 0.9, "translation": "…", "speaker": "…" }`.
     `translation` is used only in translate mode. CORS must allow the studio origin.
   - **Simulated transcript** – clearly labelled demo text for trying the overlay and export.
3. Press **Start listening**. Interim captions update as words arrive; a 1.5-second pause closes the caption.
   Captions appear on the preview (optional) and on the program canvas when **Show captions on program output**
   is on, so program video recordings and outgoing streams include them.
4. Edit any line to correct it; press Enter or leave the field. Use **Export SRT** or **Export WebVTT**.
   Only final captions are exported. Stop listening before clearing the queue.

Language support is limited to the two entries in `CAPTION_LANGUAGES` (`packages/captions`). Adding another
Nigerian language means adding one entry (locale/provider code and note); the queue, overlay and export do not change.

### Bible scripture library

- **Bundled offline**: World English Bible (American Edition) and King James Version from `public/bible/*.json`.
  Rebuild them with `python3 scripts/fetch-public-domain-bibles.py`.
- **Online (optional)**: ASV, BBE, BSB and Darby from bible-api.com; one chapter is fetched on demand and cached
  in memory. Keyword search needs a bundled or imported translation.
- **Import**: upload a JSON file with `id`, `name`, `license`, `source` and `books: [{ id, name, chapters: [["verse", ...], ...] }]`.
  Book ids are canonical (`GEN`…`REV`); common abbreviations and names are mapped. A bare books array needs
  the metadata fields too. Imported datasets are stored in IndexedDB and work offline. Only import text you are
  allowed to use.
- **Workflow**: search or browse a chapter → tick verses (or show the whole chapter) → choose a translation and
  optionally a second one to compare → **Send to preview** (preview canvas only) → **Take live** (program canvas,
  recordings and streams) → change translation or verses → **Remove from program** (fades out).
  Favourites, recent searches and the event verse list help at the service.

## Cloud workspace mode (Cloudflare API)

```bash
cd apps/api
npx wrangler d1 create lumacast                      # put the printed database_id into wrangler.toml
npx wrangler d1 execute lumacast --remote --file=migrations/0001_init.sql
npx wrangler deploy --yes                            # needs your Cloudflare login (wrangler login) or CLOUDFLARE_API_TOKEN
```

Set `ALLOWED_ORIGINS` in `wrangler.toml` to the studio origin before production use (it is `*` for local development).
Then open **Team & Events → Workspace mode → Cloud mode**, enter the Worker URL (for example
`https://lumacast-api.your-name.workers.dev`) and sign in or create an account. You can also set the default address at
build time with `VITE_LUMACAST_API_URL`. The server stores accounts, workspaces, members, roles, invitations, devices,
events and an audit log. Endpoints live under `/api/*` (see `apps/api/src/index.ts`). Secrets: none are stored in the
repository. Passwords are PBKDF2-SHA256 (100k iterations, random salt); session tokens and invitation codes are stored
only as SHA-256 hashes. The studio maps each API action to one route:

| Studio action | API route | Server permission |
| --- | --- | --- |
| Sign in / register / sign out | `POST /api/auth/login`, `/register`, `/logout` | any account |
| Create workspace | `POST /api/workspaces` | signed in |
| Load workspace and lists | `GET /api/workspaces/:id` | member |
| Create / revoke invitation | `POST` / `DELETE /api/workspaces/:id/invitations[/:inv]` | `manage-team` |
| Accept invitation | `POST /api/invitations/accept` | account email must match |
| Change roles / remove member | `PATCH` / `DELETE /api/workspaces/:id/members/:member` | `manage-team` |
| Register / revoke device | `POST` / `DELETE /api/workspaces/:id/devices[/:dev]` | `manage-team` or `contribute-camera` |
| Save / delete event | `PUT /api/workspaces/:id/events/:id`, `DELETE …` | `manage-events` |

The studio checks the same roles before it shows a button, but the server checks them again for every request.
A server error (for example 403) is shown as a notice.

## Hardware permissions (for the native wrappers that still need to be built)

- **Desktop (macOS / Windows / Linux)**: microphone/audio-device access, camera, screen recording, file access, network;
  macOS also needs hardened-runtime usage strings (`NSMicrophoneUsageDescription`, `NSCameraUsageDescription`,
  `NSScreenCaptureUsageDescription`). Accessibility is not needed by any feature so far.
- **Android (planned React Native app)**: `CAMERA`, `RECORD_AUDIO`, `INTERNET`, `ACCESS_NETWORK_STATE`,
  `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_CAMERA`, `POST_NOTIFICATIONS`, `BLUETOOTH_CONNECT`/`BLUETOOTH_SCAN` for
  headsets, `NEARBY_WIFI_DEVICES` for discovery, opt-in Do Not Disturb access, and a battery-optimisation prompt.
- **iOS (planned React Native app)**: `NSCameraUsageDescription`, `NSMicrophoneUsageDescription`,
  `NSLocalNetworkUsageDescription`, `NSBonjourServices`, notification permission; background camera is not allowed by iOS,
  so camera transmission stops when the app is backgrounded.
- The browser studio asks only for the microphone, camera or screen it needs, at the moment you press the button.

## Remaining phases (resume guide)

1. **Native desktop engine (Tauri + Rust, CPAL/FFmpeg/GStreamer)** — wrap or port the browser engine, add true multichannel
   capture (XR18 channels 1–18), RTMP push with per-destination supervision, native file recording, auto-reconnect,
   permission flows, and OS builds. Start with `cargo tauri init` inside `apps/studio`, then move the AudioEngine graph
   into a Rust `audio-core` crate and keep the React UI. The overlay and caption modules are pure TypeScript and can be
   reused in the webview UI.
2. **Relay for multi-platform RTMP** — small server that accepts WHIP in and fans out RTMP to each destination, or an
   FFmpeg-based supervisor. The destination model in `src/streaming` is already per-destination and isolated.
3. **Mobile app (React Native)** — Remote Controller mode (WebSocket control) and Wireless Camera mode (WebRTC, visible
   stop-sharing control, wake lock, battery/thermal/network monitoring, reconnect). Needs the API plus a signalling
   endpoint (Durable Object or WebSocket relay) and pairing codes.
4. **Workspace extras** — deploy the API and test it against live D1; add QR codes for invitation links, email delivery
   of invitations, event reminders and a real-time push channel so several signed-in devices see changes without "Sync now".
5. **AI upgrades** — optional local models (RNNoise/DeepFilterNet via ONNX Runtime Web or native), a bundled local ASR
   adapter for captions, and offline source separation (Demucs) for the podcast pipeline. Check model-weight licences
   before redistribution. Test Yoruba and Pidgin recognition with real speech.
6. **Streaming extras** — platform OAuth helpers, stream-health alerts, and a cloud distribution option.
7. **Bible extras** — a licensed Yoruba dataset supplied by the owner, and an OSIS/USFM importer if needed.

## Assumptions made

- The original request was cut off at Phase 4, so phases 5+ were inferred from Parts 1–15.
- "Browser build first" was chosen because Tauri/Rust cannot be compiled or verified in this environment; the browser
  engine is real and forms the reference behaviour for the native port.
- Local mode acts as a single Studio Owner session with no account. Cloud mode needs a deployed API; without one, use local mode.
