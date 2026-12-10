# Gym Companion

A free gym logger with a character that levels up as you get stronger. Log your sets, get a target for
next time, and see your progress. No ads, no tracking, and your workouts stay on your phone.

## Get it

- **Android:** [download the app](https://github.com/teo2301/gym-companion/releases/latest/download/gym-companion.apk).
  To update, install the new version over the old one; your data is kept.
- **iPhone or any browser:** open <https://teo2301.github.io/gym-companion/>, then in Safari tap
  **Share → Add to Home Screen**. Works offline.
- **Web dashboard** (computer or tablet): <https://teo2301.github.io/gym-companion/dashboard.html>. Sign in
  with a code from the app: **Other devices → Get a code**.

More detail and what's new: [download page](https://teo2301.github.io/gym-companion/download.html) ·
[privacy policy](https://teo2301.github.io/gym-companion/privacy.html)

## What it does

- **Log workouts** with 190 preset exercises and your own routines; a coach suggests your next set.
- **Progress & charts:** volume, consistency, strength by muscle, PRs and your level over time.
- **Calendar & photos:** every gym day at a glance, and progress photos that stay private unless you share them.
- **Friends (optional):** share workouts with friends and see theirs.
- **Watch app** for Wear OS: log sets from your wrist.

## Where things are

All of these are on the **home screen**. Scroll down past **Friends**; they appear once you've joined Friends.

| You want to… | Go to |
|---|---|
| See your training on a computer or big screen | **Web dashboard → Open dashboard** |
| Sign in on a computer or tablet | **Other devices → Get a code**, then open the address it shows and type the code |
| Add friends, share your invite | **Friends → 👥 Friends** |
| Email, username, recovery key, encrypted backup, sign out | **Friends → 👥 Friends → 👤 Profile** |
| Back up to a file, themes, your character | **Settings** (top right) |

<details>
<summary><b>For the server owner</b></summary>

- **Dashboard on a Tailscale device:** the dashboard lives on GitHub Pages and talks to this server through
  Funnel. On a phone or computer running Tailscale, Chrome treats the server as a local device and blocks the
  page until you allow it once: address bar icon → Permissions (Site settings) → **Local network access → Allow**.
  Devices without Tailscale need nothing. (`DASHBOARD_URL` in `social.env` can point the owner's button at
  another copy; leave it empty to use the GitHub page.)
- **Users:** `docker exec gym-social python /app/admin.py list` shows every user (no secrets).
  `… admin.py reissue <name-or-id>` gives someone who lost their login a new one-off sign-in link, keeping
  their friends, posts and photos. Each reissue is logged in `admin_audit`; tokens are never printed.
- **Email sign-in** needs `SMTP_*` in `social.env` (Gmail app password). Without it, device codes and recovery keys still work.

</details>

<details>
<summary><b>For developers</b></summary>

| Path | What |
|---|---|
| `docs/` | The web app on GitHub Pages. **Generated** by `tools/build.sh`; don't edit by hand. |
| `android/` | Android WebView shell bundling the same web app (assets also generated). |
| `tools/build.sh` | Builds `docs/` and the Android assets from the shared source and runs a leak check. `--apk` also builds the signed APK. |
| `tools/site/` | Download page, privacy policy and the web dashboard. |
| `server/` | Friends API (`social.py`, SQLite) with `admin.py` and `test_social.py`. Run with `docker compose up -d gym-social`. |
| `tools/e2e.py`, `tools/e2e_social.py` | End-to-end tests (Playwright, iPhone and Android engines). |

**Release:** bump the version in `android/app/build.gradle.kts`, add the `CHANGELOG.md` entry, update
"What's new" in `tools/site/download.html`, run `tools/build.sh --apk` and `tools/e2e.py` (expect `E2E OK`),
commit and push, then `gh release create` with the two APKs and a short note written from the changelog that includes the
web dashboard link. Delete the previous release once the new one is up.

</details>
