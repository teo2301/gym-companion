# Sollevo Friends server

Optional API behind the app's **Friends** feature (friends, a workout feed, reactions, shared progress photos,
sign-in by device code, email code or recovery key, encrypted cloud backup and web push for rest timers).
Python standard library HTTP server + SQLite, with Pillow to re-encode uploads (strips EXIF/GPS) and
pywebpush for push. Everything else in the app works with no server at all.

## Run it

```bash
docker compose up -d --build gym-social      # from the repo root; listens on 127.0.0.1:8196 only
python3 server/test_social.py                # starts a real server on a temp dir and tests it over HTTP
```

The container runs as a non-root user with a read-only filesystem, no Linux capabilities and a 256 MB memory cap.
Configuration lives in `social.env` (gitignored): extra allowed origins, optional SMTP for email sign-in, and
VAPID keys for push.

## Security notes

- Tokens, recovery keys and sign-in codes are stored as SHA-256 hashes and compared in constant time.
- Per-IP and per-email rate limits on registration, sign-in and writes; request bodies have size caps.
- All SQL is parameterised; errors return a short message, never a traceback.
- Media URLs are HMAC-signed and expire. Uploaded images are size- and pixel-capped (no decompression bombs).
- CORS allows only the app's own origins.

## For the server owner

- **Published through Tailscale Funnel** at path `/gs`:
  `tailscale funnel --bg --https=10000 --set-path=/gs http://127.0.0.1:8196`. Funnel overwrites
  `X-Forwarded-For` with the real client address, which the rate limits use.
- **Dashboard on a Tailscale device:** the dashboard lives on GitHub Pages and talks to this server through
  Funnel. On a phone or computer running Tailscale, Chrome treats the server as a local device and blocks the
  page until you allow it once: address bar icon → Permissions (Site settings) → **Local network access → Allow**.
  Devices without Tailscale need nothing. (`DASHBOARD_URL` in `social.env` can point the owner's button at
  another copy; leave it empty to use the GitHub page.)
- **Users:** `docker exec gym-social python /app/admin.py list` shows every user (no secrets).
  `… admin.py reissue <name-or-id>` gives someone who lost their login a new one-off sign-in link, keeping
  their friends, posts and photos. Each reissue is logged in `admin_audit`; tokens are never printed.
- **Email sign-in** needs `SMTP_*` in `social.env` (Gmail app password). Without it, device codes and recovery keys still work.
