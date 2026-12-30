# LumaCast Studio

An AI-powered live production studio for churches, event teams, broadcasters, podcasters and creators.
One workspace combines an audio engine, an AI Audio Engineer, OBS-style video scenes, local recording,
a multi-destination streaming manager and podcast production.

> **Status: working browser-based studio + backend API source. Not a finished native desktop or mobile product.**
> Read [Status and limits](#status-and-limits) before an event. Everything listed there is deliberate and
> labelled in the user interface.

![Produce tab](docs/screenshots/produce.png)

## Quick start

```bash
npm install
npm run dev          # http://localhost:3000  (also works on the chat preview URL)
npm test             # studio: 59 tests, API: 8 tests
npm run build        # typecheck + production bundle of the studio
npm run typecheck
npm run api:dry-run  # bundle-check the Cloudflare Worker
```

Requirements: Node 20+ (tested on Node 24), a Chromium-based browser for the studio.
Microphone, camera and screen capture need `localhost` or HTTPS and a user permission prompt.
The **Start test signal** button runs a generated tone mix so every audio feature can be tried
without hardware.

## Status and limits

### Implemented and checked

"Checked" means: unit tests, a typecheck/build, or an interaction I ran in the browser against the
dev server. It does not mean physical hardware was tested.

| Area | What exists | How it was checked |
|---|---|---|
| Audio engine | Device list, input select, 48 kHz Web Audio graph, stereo/multichannel split (up to profile limit), per-channel HPF/LPF, 5-band EQ, gate, compressor, make-up, fader, pan, mute, solo, master limiter + soft-clip ceiling, compressor-based safety, monitoring switch, L/R meters with peak hold and clip latch | Browser run with test signal (meters at about −0.9 dBFS, no false clip); processing code typechecked; not tested with a real microphone |
| AI Audio Engineer | Real FFT analysis worklet (7 bands, centroid, flatness, dominant peak, noise floor, clip count), 11 rules, Assistant mode, Automatic Engineer mode with bounded gradual changes, bypass, undo last / undo all, change history, reset baseline, explicit limits | 24 unit tests for rules/limits + browser run: findings shown, auto mode produced rate-limited changes and history |
| Video production | Scenes (create, rename, duplicate, delete, 5 defaults), sources (camera, screen, image, video file, text overlay, browser placeholder), preview canvas, program canvas, cut/fade transitions, source geometry/opacity/fit | Browser run: take to program, program canvas pixels drawn; scene edit ops unit-tested |
| Local recording | Final stereo mix, original input, per-channel mono, program video (WebM), recording health (elapsed/bytes/error), event-based file names, IndexedDB library, download/delete, storage meter | Browser run: recorded 3 s mix, saved 55.9 KB and appeared in the library; file naming unit-tested |
| Streaming manager | Up to 12 destinations (YouTube, Facebook, TikTok, Instagram, Twitch, LinkedIn, X, custom RTMP/RTMPS, custom WHIP), independent status/bitrate/retry/restart/stop, per-destination isolation, masked keys, bandwidth summary | Browser run: one simulated destination live while an RTMP destination with a missing key went to error; state logic unit-tested |
| WHIP transport | Real WebRTC-HTTP ingestion (offer POST, SDP answer, Location DELETE, `getStats` bitrate) | Code typechecked and bundled; **not tested against a real WHIP relay** |
| Test transport | Labelled simulation that reports target bitrate and sends nothing | Browser run: badge SIMULATED and count "1 (1 simulated)" |
| Podcast | Independent bus gain + recorder, markers (6 presets + custom), episode list, title/notes/artwork, trim, enhance chain, loudness normalisation (BS.1770-style LUFS), WAV export, metadata/chapters publish package, download original | Browser run: recorded episode with marker, rendered 4.7 s WAV to −16.0 LUFS, downloads enabled |
| Workspace / team / events | First creator is Studio Owner; 7 roles with a permission table; invitations with expiring codes and secure links; accept/revoke; member role changes/removal (owner protected, devices revoked); device register/revoke; event scheduling with scenes/AI/recording/podcast, phase and "Load settings" | 20 logic unit tests; UI is present; local mode only (see below) |
| Performance profiles | Lite / Standard / Studio Pro chosen from cores + memory, user override, persist to localStorage; controls canvas size/fps, AI interval, channel and camera limits | Unit-tested |
| Backend API (source) | Cloudflare Worker + D1 schema: register/login (PBKDF2), hashed session tokens, workspaces, invitations (hashed codes, expiry, email match), member roles, device registration/revocation, events, audit log; CORS | 8 unit tests for the pure rules; `wrangler deploy --dry-run` bundles cleanly; **not deployed, not wired to the studio UI, not tested against a live D1 database** |

### Simulations and honest limits

- **Test signal** – the "Start test signal" source is generated audio, marked `TEST SIGNAL` everywhere.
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
- **Browser-only persistence**: recordings and episodes live in this browser profile (IndexedDB). A closed tab cancels an
  active recording; no partial-file recovery exists.
- **Workspace is local.** Accounts, server-enforced permissions, invitation acceptance on other devices, email delivery and
  QR codes need the API deployed and connected. The roles and invitation rules are identical in both code bases.
- **Events never start microphones, cameras or streaming.** "Load settings" only sets AI mode, preview scene and input.
  Reminders and automatic device reconnection are not implemented.
- **Mobile app (React Native, Android/iOS, wireless phone cameras, remote control) is not built.** No mobile source exists yet.
- **Tauri/Rust native shell is not built.** Rust is not installed in this environment, so no untested Rust was added.
- **Spotify**: no public upload API is used or invented. The workflow is: render WAV → download WAV + artwork + JSON
  publish package → upload in Spotify for Creators or an RSS host. RSS feed generation is not built.

## Architecture

```
apps/studio   React 19 + TypeScript + Vite browser studio (the production engine)
  src/audio/        AudioEngine (Web Audio graph), analysis + gate AudioWorklets in public/worklets
  src/ai/           analysis.ts (pure rules), engineer.ts (bounded correction state machine)
  src/video/        scenes.ts (pure), compositor.ts (canvas), media.ts (streams/images/video)
  src/recording/    ClipRecorder (MediaRecorder), IndexedDB library
  src/streaming/    presets, state.ts (pure), transport.ts (WHIP + simulated), manager.ts (isolation/retries)
  src/podcast/      podcast.ts (pure model), process.ts (OfflineAudioContext render, LUFS, WAV)
  src/workspace/    logic.ts (roles, permissions, invitations, devices, events — pure)
  src/studio/       Studio service (orchestrator) + typed state; UI subscribes via useSyncExternalStore
  src/components/   Produce, Audio, AI Engineer, Stream, Record, Podcast, Team & Events
apps/api      Cloudflare Worker + D1 (auth, RBAC, invitations, devices, events, audit) — source only
```

Signal flow: `source → raw analyser → input gain → channel split → [HPF → LPF → EQ → gate → compressor → make-up →
fader → pan] per channel → master sum → limiter → soft clip (−1 dBFS ceiling) → master analyser → master gain →
monitor / recording taps / podcast bus / per-destination streaming taps`.

The UI is separated from the engines; the Studio service is the only place that wires them together.
Audio, AI, scenes and local recording never call the network.

### AI rules

Clipping, possible feedback (alert only, no automatic EQ), rumble (HPF), excessive/weak bass, muddy midrange,
harsh treble, weak vocal presence, poor clarity, elevated noise (gate threshold), uneven loudness (compressor ratio).

Automatic limits (see `src/ai/engineer.ts`): input gain only down, max 12 dB below baseline, 1 dB steps; EQ max ±6 dB,
0.5 dB steps; HPF 40–140 Hz; gate threshold −80…−15 dB; compressor ratio 1.5–6; per-kind intervals 1.5–2.5 s;
400 ms global cooldown; one change per analysis frame. Every change is recorded and undoable.

## Cloudflare API (optional, not wired to the UI yet)

```bash
cd apps/api
npx wrangler d1 create lumacast                      # put the printed database_id into wrangler.toml
npx wrangler d1 execute lumacast --remote --file=migrations/0001_init.sql
npx wrangler deploy --yes                            # needs your Cloudflare login (wrangler login) or CLOUDFLARE_API_TOKEN
```

Set `ALLOWED_ORIGINS` in `wrangler.toml` to the studio origin before production use. Endpoints live under `/api/*`
(see `apps/api/src/index.ts`). Secrets: none are stored in the repository. Passwords are PBKDF2-SHA256 (100k iterations,
random salt); session tokens and invitation codes are stored only as SHA-256 hashes.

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
   into a Rust `audio-core` crate and keep the React UI.
2. **Relay for multi-platform RTMP** — small server that accepts WHIP in and fans out RTMP to each destination, or an
   FFmpeg-based supervisor. The destination model in `src/streaming` is already per-destination and isolated.
3. **Mobile app (React Native)** — Remote Controller mode (WebSocket control) and Wireless Camera mode (WebRTC, visible
   stop-sharing control, wake lock, battery/thermal/network monitoring, reconnect). Needs the API plus a signalling
   endpoint (Durable Object or WebSocket relay) and pairing codes.
4. **Connect the studio to the API** — auth screens, workspace sync, server-enforced roles, QR codes for invitation links,
   event reminders; keep local mode as the offline fallback.
5. **AI upgrades** — optional local models (RNNoise/DeepFilterNet via ONNX Runtime Web or native) and offline source
   separation (Demucs) for the podcast pipeline. Check model-weight licences before redistribution.
6. **Streaming extras** — platform OAuth helpers, stream-health alerts, and a cloud distribution option.

## Assumptions made

- The original request was cut off at Phase 4, so phases 5+ were inferred from Parts 1–15.
- "Browser build first" was chosen because Tauri/Rust cannot be compiled or verified in this environment; the browser
  engine is real and forms the reference behaviour for the native port.
- The local workspace acts as a single Studio Owner session until the API is connected.
