# Sollevo

[![CI](https://github.com/teo2301/gym-companion/actions/workflows/ci.yml/badge.svg)](https://github.com/teo2301/gym-companion/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

A free gym logger for **Android, Wear OS and the web**. Log your sets, get a suggested target for next time,
and watch a character level up as you get stronger. No ads, no tracking, and your workouts stay on your device.
English and Italian.

<p align="center">
  <img src="branding/screenshots/home.png" width="200" alt="Home: character level and the next routine">
  <img src="branding/screenshots/workout.png" width="200" alt="Live workout: warm-ups and a target for each set">
  <img src="branding/screenshots/progress.png" width="200" alt="Progress: workouts, volume, PRs and level">
  <img src="branding/screenshots/calendar.png" width="200" alt="Training calendar with streaks">
</p>
<p align="center"><sub>Screenshots use made-up demo data (<code>tools/screenshots.py</code>).</sub></p>

## Try it

- **Web / iPhone:** <https://teo2301.github.io/gym-companion/>. It works offline; in Safari, tap
  **Share → Add to Home Screen** to install it.
- **Android:** [download the APK](https://github.com/teo2301/gym-companion/releases/latest/download/gym-companion.apk).
  Installing a newer version over the old one keeps your data.
- [What's new](CHANGELOG.md) · [privacy policy](https://teo2301.github.io/gym-companion/privacy.html)

## Features

- **Logging:** 190+ exercises, custom exercises and routines, supersets, warm-up sets, timed holds, cardio,
  interval and sprint timers, multi-week programs, and notes.
- **Coaching:** a suggested weight and reps for every set, based on your history and how hard the last one felt.
  It also warns when you rest too little before a heavy set.
- **Progress:** volume, consistency, PRs, strength by muscle group, body measurements, goals, a training calendar,
  weekly wrap-ups and achievements.
- **Wear OS app:** log sets, rest timer, cardio and sprint timers, and a tile. It syncs with the phone over the
  Wear Data Layer.
- **Private by default:** data lives in the browser's IndexedDB or the app's WebView. Backups are files you keep,
  or end-to-end encrypted when you choose cloud backup.
- **Friends (optional):** share workouts with friends through a small self-hosted server.

## How it is built

| Part | Tech | Where |
|---|---|---|
| Web app (PWA) | Plain JavaScript (no framework or bundler), service worker, IndexedDB | `docs/` |
| Android phone app | Kotlin. A WebView shell serves the bundled web app via `WebViewAssetLoader`, with native rest alarms, notifications and the watch link | `android/app` |
| Wear OS app | Kotlin, custom views, Tiles, ambient mode | `android/wear` |
| Friends server | Python standard library + SQLite in a hardened Docker container ([details](server/README.md)) | `server/` |
| Tests & tooling | Node and Python test scripts, JUnit, Playwright end-to-end, GitHub Actions | `tools/`, `android/*/src/test` |

The web app's working copy lives in a private project, where it also runs against a personal server.
`tools/build.sh` turns it into the public build in `docs/` (GitHub Pages) and the Android assets. Before it
writes anything, it runs a translation check and a **leak check** that fails the build if a private name, address
or API path would ship.

## Build and test

You need JDK 17+, the Android SDK (platform 36), Node 20+ and Python 3.11+.

```bash
git clone https://github.com/teo2301/gym-companion.git
cd gym-companion/android
echo "sdk.dir=$ANDROID_HOME" > local.properties     # path to your Android SDK

./gradlew :app:assembleDebug :wear:assembleDebug                 # phone + watch APKs
./gradlew :app:testDebugUnitTest :wear:testDebugUnitTest         # Kotlin unit tests
./gradlew :app:lintDebug :wear:lintDebug

cd .. && pip install -r server/requirements.txt
tools/test_public.sh        # web app logic (41 test files) + Friends server tests
```

APKs land in `android/app/build/outputs/apk/` and `android/wear/build/outputs/apk/`. Release builds are signed
only when a keystore properties file exists outside the repo (see `android/app/build.gradle.kts`). To try the web
app locally, serve the `docs/` folder (`python3 -m http.server -d docs`).

CI runs all of the above on every push and pull request. The full owner-side run (`tools/test_all.sh`) also
compares results against a private copy of real workout data and runs Playwright on WebKit and Chromium.

## Licence

[MIT](LICENSE) for the code. The Inter font is under the SIL Open Font License (`docs/fonts/OFL-Inter.txt`).
The character art was generated with Google Gemini and edited with the scripts in `tools/`.
