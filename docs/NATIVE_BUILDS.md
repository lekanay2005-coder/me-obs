# Android and desktop builds

The Android app uses Capacitor and the desktop apps use Electron. All package the shared
LumaCast studio interface. The native shells do not include a CPAL audio engine or XR18
18-channel capture. Browser/WebView media capabilities still apply.

## Build artifacts in GitHub Actions

The **Native studio builds** workflow builds an Android debug APK, macOS DMG/ZIP,
Windows installer/ZIP and Linux AppImage/tar.gz files for ARM64 and x64.
It runs on pushes to `main` and `feat/native-packaging` and can also
be started from the Actions tab. Download the artifacts from the completed workflow run.
The APK is intended for device testing. macOS distribution signing and notarization are
not configured. A successful build does not establish that capture works on hardware.

## Local Android build

Install Node 24, JDK 21 and the Android SDK with platform 37. Set the SDK location in
Android Studio or `ANDROID_HOME`. From the repository root run

```sh
npm ci
npm run mobile:sync
cd apps/mobile/android
./gradlew assembleDebug
```

On Windows use `gradlew.bat assembleDebug`. The APK is written to
`app/build/outputs/apk/debug/`. Install it on a test Android device and verify microphone,
camera, recording, playback and workspace sync individually.

## Local desktop builds

Install Node 24 and run `npm ci` on the target operating system. Then run the
matching command below from the repository root.

| Operating system | Command | Output |
| --- | --- | --- |
| Windows | `npm run desktop:win` | EXE and ZIP |
| Linux | `npm run desktop:linux` | AppImage and tar.gz |
| macOS | `npm run desktop:mac` | DMG and ZIP |

Files are written to `apps/desktop/release/`. Select the package matching the
computer's processor architecture. The build workflow runs each platform on its
own operating system.

### macOS

On a Mac with Node 24 and the Xcode command-line tools, run

```sh
npm ci
npm run desktop:mac
```

The DMG and ZIP files are written to `apps/desktop/release/`. Verify launch, media access,
recording and playback on the intended Mac. Distribution signing and notarization require
separate Apple developer resources.

## Shared workspace testing

Both installations need access to the same deployed LumaCast Cloudflare API and workspace.
Set the API address in **Team & Events → Cloud mode** on each device. The build can also
read `VITE_LUMACAST_API_URL` from the environment. The workflow reads the optional
`LUMACAST_API_URL` repository variable. Workspace and event refresh is periodic while the
app is visible. Publish text scenes to an event and select **Sync text scenes** on the other
device. Local media, device routing, recordings and live output do not synchronize.

Android WebView and Electron may lack browser speech recognition or screen-capture features.
Verify these on the actual devices and use the existing HTTP caption provider where needed.
