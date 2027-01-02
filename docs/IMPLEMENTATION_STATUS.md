# Implementation status

## Native packaging foundation

- Generated the Capacitor Android project and added an Electron macOS shell.
- Added Android and macOS artifact build jobs in `.github/workflows/native-builds.yml`.
- Android asset synchronization and the shared web build passed on Windows. Native
  compilation and device tests remain unverified. The local environment lacks the Android
  SDK/JDK and macOS build tools. See `NATIVE_BUILDS.md`.

## Responsive interface and web installation

- Added a warm responsive console, expandable section navigation and a mobile bottom bar.
- Added a web manifest, icons, install guidance and a production offline app shell.
- Added periodic visible-window cloud workspace/event refresh and explicit event text-scene
  publishing and syncing. Media and device capture remain local.
- Android SDK and Apple build tools were unavailable. No APK, macOS installer, hosted deployment
  or real two-device synchronization test was produced. See README for setup.

## Audio foundation

- Added a capture lifecycle contract and capability reporting for the browser backend.
- Added per-strip capture-channel selection and validation. The analysis branch no longer sits in
  the multichannel signal path.
- Added input-ended handling and device-list refresh on device changes.
- Added routing and listener-lifecycle tests and an XR18 verification guide in `AUDIO_ENGINE.md`.
- Fixed caption-session cancellation so a pending microphone permission request releases its
  tracks after stopping, and stale recognizer callbacks cannot affect a later session. Stopping
  HTTP recognition cancels pending requests and discards the unfinished chunk.

## Checks

Baseline `npm ci --no-audit --no-fund`, `npm test`, `npm run typecheck` and `npm run build`
completed. The initial sandboxed test and build runs failed because esbuild could not read ancestor
directories. Both passed on retry outside the sandbox. Baseline tests passed 103 cases.

The final changes passed `npm test` (108 cases), `npm run typecheck` and `npm run build`.
No physical audio or speech-recognition tests were run. API smoke and deployment checks were
not run. No cloud deployment was performed.

## Roadmap and limits

- P0: Browser routing and disconnect handling improved. The wider reliability roadmap remains open.
- P1: No Rust/Cargo toolchain was available. No native shell, CPAL capture, native enumeration or
  18-channel hardware verification has been completed. The browser remains capped by its profile.
- P2: Existing WHIP and simulated transports remain unchanged. RTMP relay and platform broadcasts
  remain unverified and unimplemented in this milestone.
- P3: Mobile companion remains unimplemented.
- P4: Existing browser, HTTP and simulated caption sources remain unchanged. Real Yoruba and Pidgin
  recognition quality remains unverified.
- P5: Cloud workspace source exists. No deployment or multi-device verification was performed.
- P6: Existing measurement-driven audio rules remain unchanged.

## Next task

Provision a Rust toolchain and platform audio development dependencies, then implement and test
native device enumeration and capture against the lifecycle contract. Verify channel isolation on
an XR18 using the hardware guide before claiming support.
