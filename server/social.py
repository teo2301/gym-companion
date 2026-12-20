#!/usr/bin/env python3
"""Sollevo social API: profiles, friends, and friends-only workout posts with photos.

Small and self-contained (stdlib + Pillow, SQLite). For friends & family on a home server for now;
the app only talks to this one API, so it can move to a cloud host later by changing the base URL.

Auth: two ways in, both produce a bearer token.
  * Legacy / app: POST /api/register returns a secret token the app keeps. The phone can also use a
    recovery key (POST /api/recover).
  * Email: POST /api/auth/start emails a 6-digit one-time code, POST /api/auth/verify swaps it for a
    token. Each device gets its own row in `sessions`, so signing in on the web never logs the phone out.
  * No passwords are stored. Only SHA-256 hashes of tokens and codes live in SQLite.
A logged-in device can mint a 5-minute device code (POST /api/auth/device) for another device
(POST /api/auth/device/redeem), which is how the web dashboard signs in without email.

Friends: each user has a friend code and an optional unique username; adding either makes you friends
both ways (sharing the code/username is the consent). Unfriend any time; reset your code so an old one
can't be reused.

Visibility: a post (and its photo, likes, comments) is visible only to its author and their friends.
Photos/avatars are re-encoded server-side (EXIF/GPS stripped, size capped) and served only through
signed, expiring /media URLs handed out in responses to people allowed to see them.

Backups: a user may store ONE encrypted blob (PUT/GET/DELETE /api/me/backup). It is ciphertext from the
app; the server has no key and cannot read it.

Endpoints (all JSON unless noted; prefix /gs is accepted and stripped):
  POST   /api/register              {name}                -> {token, me}
  POST   /api/auth/start            {email, name?}        -> {sent}   (code emailed; same answer for new/known)
  POST   /api/auth/verify           {email, code, name?}  -> {token, me}
  POST   /api/auth/device                                 -> {code, expires}   (logged in; for another device)
  POST   /api/auth/device/redeem    {code}                -> {token, me}
  POST   /api/auth/link             {email}               -> {sent}   (attach email to this account)
  POST   /api/auth/link/verify      {email, code}         -> {me}
  POST   /api/auth/logout                                 -> {ok}     (this device's session only)
  POST   /api/me/username           {username}            -> {me}
  PUT    /api/me/backup             {blob}                -> {size}   (encrypted, max 8 MB)
  GET    /api/me/backup                                   -> {blob, size, updated}
  DELETE /api/me/backup                                   -> {ok}
  GET    /api/me                                          -> {me}
  POST   /api/me                    {name}                -> {me}
  PUT    /api/me/avatar             raw image body        -> {me}
  POST   /api/me/code                                     -> {me}   (new friend code)
  DELETE /api/me                                          -> {ok}   (account + everything in it)
  GET    /api/friends                                     -> {friends:[...]}
  POST   /api/friends               {code}                -> {friend}
  DELETE /api/friends/<id>                                -> {ok}
  GET    /api/challenges?week=YYYY-MM-DD                  -> {week, people, rank, group}   (me + friends)
  POST   /api/posts                 {caption, workout}    -> {post}
  PUT    /api/posts/<id>/photo      raw image body        -> {post}
  DELETE /api/posts/<id>                                  -> {ok}
  GET    /api/feed?before=<ms>                            -> {posts:[...]}
  PUT    /api/me/profile            snapshot              -> {ok}   (whitelisted; {shared:false} = name + level only)
  GET    /api/users/<id>                                  -> {user, profile, photos}   (friends + self only)
  GET    /api/me/photos                                   -> {photos:[...]}   (my public photos)
  PUT    /api/me/photos?kind=&date=&lv=  raw image body   -> {photo}   (make one photo public: friends-only)
  DELETE /api/me/photos/<id>                              -> {ok}   (back to private: deleted from the server)
  POST   /api/me/photos/keep        {ids:[...]}           -> {ok, removed}   (drop public copies the phone no longer has)
  POST   /api/posts/<id>/like                             -> {liked, likes}   (toggle)
  POST   /api/users/<id>/react      {k, ex, kind}         -> {on, reactions}   (toggle; friends only, on a workout card
                                                                          in their current profile; kind weight|reps|clap)
  GET    /api/me/reactions                                -> {reactions:[...]}   (friends' reactions to my workouts, 60 days)
  GET    /api/posts/<id>/comments                         -> {comments:[...]}
  POST   /api/posts/<id>/comments   {text}                -> {comment}
  DELETE /api/comments/<id>                               -> {ok}   (yours, or on your post)
  GET    /media/<file>?e=&s=        signed image (JPEG)
  GET    /health
"""
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import unicodedata
from collections import defaultdict, deque
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse, urlsplit

from PIL import Image, ImageOps

DATA = Path(os.environ.get("DATA_DIR", "/data"))
MEDIA = DATA / "media"
DB_PATH = DATA / "social.db"
PORT = int(os.environ.get("PORT", "8000"))
PREFIX = "/gs"
ORIGINS = set(filter(None, os.environ.get("ORIGINS", ",".join([
    "https://teo2301.github.io",                    # public web app (iPhone etc.)
    "https://appassets.androidplatform.net",        # public Android app (WebViewAssetLoader)
])).split(",")))

MAX_JSON = 16 * 1024
MAX_PROFILE_JSON = 1024 * 1024        # stats snapshot incl. the whole dated workout list (a few hundred KB at most)
MAX_SYNC_JSON = 6 * 1024 * 1024          # owner-only workout sync (whole history, a few hundred KB in practice)
OWNER_UPSTREAM = os.environ.get("OWNER_UPSTREAM", "").rstrip("/")   # the owner's private gym server (proxied for the owner only)
OWNER_SRV = {"plan", "progress", "live", "op", "history", "workouts", "stats", "workout", "note", "routine", "custom", "backup"}
DASHBOARD_URL = os.environ.get("DASHBOARD_URL", "")   # shown to the owner only, never baked into the public app
# Web Push (PWA rest alert: "Rest over"). VAPID keys in social.env (base64url); unset = the feature is off and
# /api/me/push says so. Only known push services are allowed as endpoints (the server posts to them).
VAPID_PUBLIC_KEY = os.environ.get("VAPID_PUBLIC_KEY", "").strip()
VAPID_PRIVATE_KEY = os.environ.get("VAPID_PRIVATE_KEY", "").strip()
VAPID_SUBJECT = os.environ.get("VAPID_SUBJECT", "mailto:teo2301@users.noreply.github.com").strip()
PUSH_ENABLED = bool(VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY)
PUSH_HOSTS = ("fcm.googleapis.com", "android.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", "notify.windows.com")
PUSH_TTL = 600
REST_MAX_AHEAD = 30 * 60 * 1000      # a rest timer further than 30 minutes ahead is not a real rest
MAX_IMAGE = 8 * 1024 * 1024          # upload cap; the app resizes to ~1600px first, so ~0.3-1 MB
PHOTO_PX, AVATAR_PX = 1600, 256
MEDIA_TTL = 6 * 3600                 # signed media links last 6 h (feeds are refetched often)
MEDIA_CAP = 5 * 1024 ** 3            # refuse new photos past 5 GB total (protects the disk)
MAX_POSTS_PER_USER = 2000
MAX_PHOTOS_PER_USER = 200            # public progress / character photos
MAX_BACKUP = 8 * 1024 * 1024         # encrypted cloud backup (ciphertext only; the server cannot read it)
PROFILE_PHOTO_PX = 1280
FEED_PAGE = 20
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"    # no 0/O, 1/I/L

# --- accounts (email one-time codes, multi-device sessions) ---
AUTH_CODE_TTL = 10 * 60 * 1000       # email code lives 10 minutes
DEVICE_CODE_TTL = 5 * 60 * 1000      # phone -> web login code lives 5 minutes
AUTH_MAX_ATTEMPTS = 6
USERNAME_RE = re.compile(r"^[a-z0-9_]{3,20}$")
AUTH_DEBUG = os.environ.get("AUTH_DEBUG") == "1"      # tests only: echo the code instead of emailing it
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587") or 587)
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASS = os.environ.get("SMTP_PASS", "")
SMTP_FROM = os.environ.get("SMTP_FROM", SMTP_USER)
MAIL_TIMEOUT = 15

Image.MAX_IMAGE_PIXELS = 50_000_000  # refuse decompression bombs

# (requests, seconds) per key
RATES = {"register": (5, 3600), "write": (120, 600), "upload": (40, 3600), "read": (900, 600),
         "auth": (12, 600), "auth_email": (5, 3600)}
_hits = defaultdict(deque)
_lock = threading.Lock()
_db_lock = threading.Lock()


# ---------------------------------------------------------------- storage
def db():
    con = sqlite3.connect(DB_PATH, timeout=10, isolation_level=None)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


def init_db():
    DATA.mkdir(parents=True, exist_ok=True)
    MEDIA.mkdir(exist_ok=True)
    con = db()
    con.execute("PRAGMA journal_mode = WAL")
    con.executescript("""
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      code TEXT UNIQUE NOT NULL, avatar TEXT, created INTEGER NOT NULL, last_seen INTEGER);
    CREATE TABLE IF NOT EXISTS friends (
      a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created INTEGER NOT NULL, PRIMARY KEY (a, b));
    CREATE TABLE IF NOT EXISTS posts (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created INTEGER NOT NULL, caption TEXT NOT NULL DEFAULT '', workout TEXT, photo TEXT);
    CREATE INDEX IF NOT EXISTS posts_by_time ON posts(created);
    CREATE TABLE IF NOT EXISTS likes (
      post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created INTEGER NOT NULL, PRIMARY KEY (post_id, user_id));
    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created INTEGER NOT NULL, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      data TEXT NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, date TEXT NOT NULL, lv INTEGER NOT NULL DEFAULT 0, file TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS photos_by_user ON photos(user_id, date);
    """)
    try:
        con.execute("ALTER TABLE users ADD COLUMN recovery_hash TEXT")   # recovery key (hashed), see /api/recover
    except sqlite3.OperationalError:
        pass
    # Accounts (2026-12): additive only, so every existing token/code keeps working.
    for col, ddl in (("email", "TEXT"), ("email_verified", "INTEGER NOT NULL DEFAULT 0"), ("username", "TEXT")):
        try:
            con.execute("ALTER TABLE users ADD COLUMN %s %s" % (col, ddl))
        except sqlite3.OperationalError:
            pass
    con.executescript("""
    CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email) WHERE email IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS users_username ON users(username) WHERE username IS NOT NULL;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT UNIQUE NOT NULL, created INTEGER NOT NULL, last_seen INTEGER, label TEXT);
    CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS auth_codes (
      id TEXT PRIMARY KEY, email TEXT NOT NULL DEFAULT '', user_id TEXT, purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL, name TEXT, created INTEGER NOT NULL, expires INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS auth_codes_by_email ON auth_codes(email, created);
    CREATE TABLE IF NOT EXISTS backups (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      blob TEXT NOT NULL, size INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS reactions (
      to_user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      from_user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      wk TEXT NOT NULL, ex TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, created INTEGER NOT NULL,
      PRIMARY KEY (to_user, from_user, wk, ex, kind));
    CREATE INDEX IF NOT EXISTS reactions_to ON reactions(to_user, created);
    CREATE TABLE IF NOT EXISTS push_subs (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      lang TEXT NOT NULL DEFAULT 'en', created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS push_subs_by_user ON push_subs(user_id);
    CREATE TABLE IF NOT EXISTS rest_due (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      until INTEGER NOT NULL, next TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS rest_due_by_until ON rest_due(until);
    """)
    if not con.execute("SELECT v FROM meta WHERE k='media_key'").fetchone():
        con.execute("INSERT INTO meta VALUES ('media_key', ?)", (secrets.token_hex(32),))
    con.close()


def media_key():
    con = db()
    try:
        return con.execute("SELECT v FROM meta WHERE k='media_key'").fetchone()[0].encode()
    finally:
        con.close()


def now_ms():
    return int(time.time() * 1000)


# ---------------------------------------------------------------- accounts + mail
def new_token():
    return secrets.token_urlsafe(32)


def token_hash(t):
    return hashlib.sha256(str(t).encode()).hexdigest()


def make_session(con, uid, label=""):
    """A device login that does not invalidate the phone's token (multi-device)."""
    tok = new_token()
    con.execute("INSERT INTO sessions VALUES (?,?,?,?,?,?)",
                (secrets.token_hex(8), uid, token_hash(tok), now_ms(), now_ms(), clean_text(label, 40)))
    return tok


def normalize_email(s):
    s = str(s or "").strip().lower()
    if len(s) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", s):
        return ""
    return s


def normalize_username(s):
    s = str(s or "").strip().lower().lstrip("@")
    return s if USERNAME_RE.fullmatch(s) else ""


# Transactional emails in the app's languages. The app sends its current language (`lang`) with the request that
# triggers the email; anything unknown gets English, the way the app falls back.
MAIL = {
    "en": {
        "login_subject": "Your Sollevo code",
        "login_body": "Your sign-in code is %s\n\nIt expires in 10 minutes. If you didn't ask for it, you can ignore this email.\n",
        "link_subject": "Confirm your Sollevo email",
        "link_body": "Your confirmation code is %s\n\nIt expires in 10 minutes.\n",
    },
    "it": {
        "login_subject": "Il tuo codice Sollevo",
        "login_body": "Il tuo codice di accesso è %s\n\nScade tra 10 minuti. Se non l\u2019hai richiesto tu, puoi ignorare questa email.\n",
        "link_subject": "Conferma la tua email Sollevo",
        "link_body": "Il tuo codice di conferma è %s\n\nScade tra 10 minuti.\n",
    },
}


def mail_text(kind, code, lang=None):
    """Subject and body of one email (kind: login | link) for a language code ('it', anything else -> 'en')."""
    L = MAIL.get(str(lang or "").strip().lower()[:2], MAIL["en"])
    return L[kind + "_subject"], L[kind + "_body"] % code


def send_mail(to, subject, body):
    """Best effort transactional mail. Returns False when SMTP is not configured or fails."""
    if not SMTP_HOST or not SMTP_FROM:
        sys.stderr.write("mail not configured: %s (%s)\n" % (subject, to))
        return False
    try:
        import smtplib
        from email.message import EmailMessage
        msg = EmailMessage()
        msg["From"] = SMTP_FROM
        msg["To"] = to
        msg["Subject"] = subject
        msg.set_content(body)
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=MAIL_TIMEOUT) as s:
            s.starttls()
            if SMTP_USER:
                s.login(SMTP_USER, SMTP_PASS)
            s.send_message(msg)
        return True
    except Exception as e:  # never leak an SMTP traceback to the client
        sys.stderr.write("mail failed: %s\n" % e.__class__.__name__)
        return False


def issue_code(con, email, uid, purpose, name=None, ttl=AUTH_CODE_TTL):
    """Store a hashed one-time code and return the plaintext (never persisted)."""
    code = "%06d" % secrets.randbelow(1000000)
    con.execute("INSERT INTO auth_codes VALUES (?,?,?,?,?,?,?,?,?,?)",
                (secrets.token_hex(8), email, uid, purpose, token_hash(code), name,
                 now_ms(), now_ms() + ttl, 0, 0))
    return code


def code_row(con, email, purpose):
    return con.execute("SELECT * FROM auth_codes WHERE email=? AND purpose=? AND used=0 ORDER BY created DESC LIMIT 1",
                       (email, purpose)).fetchone()


def code_ok(con, row, code):
    """Constant-time check, expiry and attempt cap. Raises the friendly error."""
    if not row:
        raise ApiError(400, "that code has expired — request a new one")
    if row["used"]:
        raise ApiError(400, "that code was already used — request a new one")
    if row["expires"] < now_ms():
        raise ApiError(400, "that code has expired — request a new one")
    if row["attempts"] >= AUTH_MAX_ATTEMPTS:
        raise ApiError(429, "too many attempts — request a new one")
    if not hmac.compare_digest(row["code_hash"], token_hash(code)):
        con.execute("UPDATE auth_codes SET attempts=attempts+1 WHERE id=?", (row["id"],))
        raise ApiError(400, "that code isn’t right")
    con.execute("UPDATE auth_codes SET used=1 WHERE id=?", (row["id"],))


# ---------------------------------------------------------------- helpers
def clean_text(s, limit, multiline=False):
    s = unicodedata.normalize("NFC", str(s or ""))
    keep = "\n" if multiline else ""
    s = "".join(ch for ch in s if ch in keep or unicodedata.category(ch)[0] != "C")
    s = re.sub(r"\n{3,}", "\n\n", s) if multiline else re.sub(r"\s+", " ", s)
    return s.strip()[:limit]


def new_code(con):
    while True:
        raw = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
        code = raw[:4] + "-" + raw[4:]
        if not con.execute("SELECT 1 FROM users WHERE code=?", (code,)).fetchone():
            return code


def norm_code(code):
    raw = re.sub(r"[^A-Z0-9]", "", str(code or "").upper())
    return raw[:4] + "-" + raw[4:8] if len(raw) == 8 else ""


def sign(name, exp):
    return hmac.new(MEDIA_KEY, ("%s|%d" % (name, exp)).encode(), hashlib.sha256).hexdigest()[:32]


def media_url(name):
    if not name:
        return None
    exp = (int(time.time()) // 3600 + 1) * 3600 + MEDIA_TTL   # rounded, so URLs stay cacheable for an hour
    return "%s/media/%s?e=%d&s=%s" % (PREFIX, name, exp, sign(name, exp))


def media_bytes_used():
    return sum(p.stat().st_size for p in MEDIA.glob("*.jpg"))


def save_image(raw, px, square=False):
    """Decode, fix orientation, strip all metadata, cap the size, re-encode as JPEG. -> filename."""
    try:
        im = Image.open(io.BytesIO(raw))
        if im.format not in ("JPEG", "PNG", "WEBP", "GIF"):
            raise ValueError("unsupported image type")
        im.load()
        im = ImageOps.exif_transpose(im)
    except (OSError, ValueError, Image.DecompressionBombError) as e:
        raise ValueError("not a usable image (%s)" % e.__class__.__name__)
    if im.mode not in ("RGB", "L"):
        bg = Image.new("RGB", im.size, (12, 14, 18))
        im = im.convert("RGBA")
        bg.paste(im, mask=im.split()[-1])
        im = bg
    im = im.convert("RGB")
    if square:
        im = ImageOps.fit(im, (px, px), Image.LANCZOS)
    else:
        im.thumbnail((px, px), Image.LANCZOS)
    name = secrets.token_hex(16) + ".jpg"
    out = io.BytesIO()
    im.save(out, "JPEG", quality=84 if square else 82, optimize=True, progressive=True)   # no exif= -> none written
    (MEDIA / name).write_bytes(out.getvalue())
    return name


def drop_media(name):
    if name and re.fullmatch(r"[0-9a-f]{32}\.jpg", name):
        try:
            (MEDIA / name).unlink()
        except FileNotFoundError:
            pass


def clean_workout(w):
    """Whitelist the workout card the app sends (it's shown to friends, never trusted as data)."""
    if not isinstance(w, dict):
        return None
    num = lambda v, lo, hi: max(lo, min(hi, float(v))) if isinstance(v, (int, float)) else 0
    lifts = []
    for x in (w.get("lifts") or [])[:8]:
        if isinstance(x, dict) and x.get("name"):
            lifts.append({"name": clean_text(x["name"], 60), "w": round(num(x.get("w"), 0, 1000), 2),
                          "r": int(num(x.get("r"), 0, 1000)), "sets": int(num(x.get("sets"), 0, 100))})
    out = {"title": clean_text(w.get("title"), 60) or "Workout",
           "date": clean_text(w.get("date"), 10), "minutes": int(num(w.get("minutes"), 0, 1000)),
           "sets": int(num(w.get("sets"), 0, 2000)), "volume": int(num(w.get("volume"), 0, 10_000_000)),
           "lv": int(num(w.get("lv"), 0, 50)), "tier": clean_text(w.get("tier"), 20),
           "lifts": lifts, "prs": [clean_text(p, 80) for p in (w.get("prs") or [])[:8] if p]}
    ex = clean_workout_detail(w.get("ex"))
    if ex:
        out["ex"] = ex
    k = str(w.get("k") or "")
    if re.fullmatch(r"\d{1,16}", k):
        out["k"] = k                     # the workout's start time (ms): what friends' reactions attach to
    return out


REACTION_KINDS = ("weight", "reps", "clap")
REACTION_DAYS = 60


def reactions_on(con, owner, viewer, keys=None):
    """Reactions on `owner`'s workouts, as `viewer` (a friend or the owner) may see them: who, which workout/exercise, what."""
    since = now_ms() - REACTION_DAYS * 86400000
    rows = con.execute("SELECT r.*, u.name FROM reactions r JOIN users u ON u.id=r.from_user "
                       "WHERE r.to_user=? AND r.created>=? ORDER BY r.created", (owner, since)).fetchall()
    return [{"k": r["wk"], "ex": r["ex"], "kind": r["kind"], "from": r["from_user"], "name": r["name"],
             "mine": r["from_user"] == viewer, "at": r["created"]}
            for r in rows if keys is None or r["wk"] in keys]


SET_TAGS = {"warmup", "failure", "restpause", "backoff", "drop", "cardio"}


def clean_workout_detail(ex):
    """Every exercise and set of a shared workout (tap a friend's workout to see it). Optional: older apps don't send it.
    Each set is [kg, reps] plus optional t (tag), sec (timed/cardio) and km (cardio); all clamped, at most 30 x 30."""
    out = []
    for x in (ex if isinstance(ex, list) else [])[:30]:
        if not isinstance(x, dict) or not x.get("n"):
            continue
        sets = []
        for s in (x.get("s") if isinstance(x.get("s"), list) else [])[:30]:
            if not isinstance(s, dict):
                continue
            c = {"w": _num(s.get("w"), 0, 1000, 2), "r": _num(s.get("r"), 0, 1000)}
            t = str(s.get("t") or "")
            if t in SET_TAGS:
                c["t"] = t
            if s.get("sec"):
                c["sec"] = _num(s.get("sec"), 0, 86400)
            if s.get("km"):
                c["km"] = _num(s.get("km"), 0, 1000, 2)
            sets.append(c)
        if sets:
            out.append({"n": clean_text(x["n"], 60), "s": sets})
    return out


def _num(v, lo, hi, nd=None):
    if not isinstance(v, (int, float)) or isinstance(v, bool) or v != v:
        return 0
    v = max(lo, min(hi, float(v)))
    return int(v) if nd is None else round(v, nd)


def _date(s):
    s = str(s or "")
    return s if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s) else ""


def _key(s):
    s = str(s or "")
    return s if re.fullmatch(r"[a-z_]{1,24}", s) else ""


def _opt(v, lo, hi, nd=1):
    return None if v is None else _num(v, lo, hi, nd)


# phase Q: the scene behind the character is a cosmetic id, so only the ids the app knows survive
SCENE_IDS = {"none", "garage", "park", "beach", "rooftop", "arena", "summit", "stage"}
_ACH_ID = re.compile(r"^[a-z0-9_]{1,40}$")


def clean_profile(b):
    """Whitelist the stats snapshot friends can view: level, muscle levels, headline stats, recent workout cards,
    and (v1.19) the dated workout list for the calendar + the numbers behind every Progress card. Everything is
    re-built field by field from known keys with clamped numbers and short cleaned strings; nothing else survives.
    {shared: false} (the "Share my stats" switch is off) keeps only the name (on the account) and the level.
    The optional "body" block (weight / height / favourite lift) is accepted only when shared is on. The optional
    "routines" list (the "Share my routines" switch) is independent and kept either way."""
    b = b if isinstance(b, dict) else {}
    base = {"lv": _num(b.get("lv"), 0, 50), "tier": clean_text(b.get("tier"), 20),
            "score": _num(b.get("score"), -1, 5, 3), "xp": _num(b.get("xp"), 0, 1, 3)}
    routines = clean_routines(b.get("routines"))
    if b.get("shared") is False:
        return dict(base, shared=False, **({"routines": routines} if routines else {}))
    muscles = []
    for m in (b.get("muscles") or [])[:30]:
        if isinstance(m, dict) and m.get("name"):
            muscles.append({"name": clean_text(m["name"], 30), "level": clean_text(m.get("level"), 20),
                            "score": _num(m.get("score"), -1, 5, 2), "lift": clean_text(m.get("lift"), 60)})
    st = b.get("stats") if isinstance(b.get("stats"), dict) else {}
    workouts = []
    for w in (b.get("workouts") or [])[:20]:
        cw = clean_workout(w)
        if cw:
            cw["lifts"] = cw["lifts"][:6]
            workouts.append(cw)
    days = []                                   # calendar: every workout, compact (date, title, min, kg, sets)
    for d in (b.get("days") or [])[:3000]:
        if isinstance(d, dict) and _date(d.get("d")):
            days.append({"d": _date(d["d"]), "t": clean_text(d.get("t"), 60) or "Workout", "m": _num(d.get("m"), 0, 1000),
                         "v": _num(d.get("v"), 0, 10_000_000), "s": _num(d.get("s"), 0, 2000)})
    wk = b.get("week") if isinstance(b.get("week"), dict) else None
    week = None
    if wk:
        week = {"workouts": _num(wk.get("workouts"), 0, 100), "streak_weeks": _num(wk.get("streak_weeks"), 0, 1000),
                "best_week": _num(wk.get("best_week"), 0, 100), "avg_workouts_4w": _opt(wk.get("avg_workouts_4w"), 0, 50),
                "avg_workouts_12w": _opt(wk.get("avg_workouts_12w"), 0, 50), "avg_sets_4w": _opt(wk.get("avg_sets_4w"), 0, 2000),
                "weeks": [{"week": _date(x.get("week")), "workouts": _num(x.get("workouts"), 0, 100)}
                          for x in (wk.get("weeks") or [])[:60] if isinstance(x, dict)]}
    out = dict(base, shared=True, muscles=muscles, workouts=workouts, days=days, week=week,
               stats={"workouts": _num(st.get("workouts"), 0, 100000), "volume": _num(st.get("volume"), 0, 1e9),
                      "streak_weeks": _num(st.get("streak_weeks"), 0, 1000), "avg_week": _num(st.get("avg_week"), 0, 50, 1),
                      "since": clean_text(st.get("since"), 10)})
    out["progress"] = clean_progress(b.get("progress"))
    out["body"] = clean_body(b.get("body"))
    out["achievements"] = clean_achievements(b.get("achievements"))
    if out["achievements"] is None:
        del out["achievements"]
    scene = str(b.get("bg") or "").strip().lower()
    if scene in SCENE_IDS:
        out["bg"] = scene
    if routines:
        out["routines"] = routines
    return out


def clean_routines(list_):
    """Shared routines (optional; the "Share my routines" switch, independent of "Share my stats"):
    at most 20 routines of 40-char names, each 1-20 exercises; an exercise is a name or {name, ss} with a
    one-letter superset group. Anything else is dropped."""
    out = []
    for r in (list_ if isinstance(list_, list) else [])[:20]:
        if not isinstance(r, dict):
            continue
        name = clean_text(r.get("name"), 40)
        exs = []
        for x in (r.get("exercises") if isinstance(r.get("exercises"), list) else [])[:20]:
            ss = ""
            if isinstance(x, str):
                nm = clean_text(x, 80)
            elif isinstance(x, dict):
                nm = clean_text(x.get("name"), 80)
                g = str(x.get("ss") or "").strip().upper()
                ss = g if len(g) == 1 and "A" <= g <= "Z" else ""
            else:
                continue
            if nm:
                exs.append({"name": nm, "ss": ss} if ss else nm)
        if name and exs:
            out.append({"name": name, "exercises": exs[:20]})
    return out


def clean_achievements(a):
    """phase D: the count and at most three achievement ids (the hardest-earned), never the whole list.
    Any other key, a non-string id or an id outside the app's slug alphabet is dropped."""
    if not isinstance(a, dict):
        return None
    top = []
    for x in (a.get("top") or [])[:3]:
        if isinstance(x, str) and _ACH_ID.match(x) and x not in top:
            top.append(x)
    count = _num(a.get("count"), 0, 1000)
    if not count and not top:
        return None
    return {"count": count, "top": top}


def clean_body(v):
    """Optional "about me" the user chose to show friends: weight (kg), height (cm), favourite lift. Each key is
    present only if the person ticked it in the app; the app never sends it otherwise. Clamped and cleaned."""
    if not isinstance(v, dict):
        return None
    out = {}
    if v.get("bw") is not None:
        out["bw"] = _num(v["bw"], 20, 400, 1)
    if v.get("ht") is not None:
        out["ht"] = _num(v["ht"], 100, 250, 0)
    fav = clean_text(v.get("fav"), 80)
    if fav:
        out["fav"] = fav
    return out or None


def clean_progress(p):
    """The numbers the Progress cards are drawn from (GymCore.stats + GymCore.progress), read-only for friends.
    Bodyweight is deliberately NOT accepted: it isn't shared."""
    if not isinstance(p, dict):
        return None
    st = p.get("stats") if isinstance(p.get("stats"), dict) else {}
    pr = p.get("prog") if isinstance(p.get("prog"), dict) else {}
    wos = [{"date": _date(w.get("date")), "title": clean_text(w.get("title"), 60) or "Workout", "minutes": _num(w.get("minutes"), 0, 1000),
            "sets": _num(w.get("sets"), 0, 2000), "reps": _num(w.get("reps"), 0, 100000), "volume": _num(w.get("volume"), 0, 10_000_000)}
           for w in (st.get("workouts") or [])[-3000:] if isinstance(w, dict) and _date(w.get("date"))]
    exs = []
    for x in (st.get("exercises") or [])[:200]:
        if isinstance(x, dict) and x.get("name"):
            exs.append({"name": clean_text(x["name"], 80), "sessions": _num(x.get("sessions"), 0, 100000),
                        "first_date": _date(x.get("first_date")), "last_date": _date(x.get("last_date")),
                        "best_e1rm": _num(x.get("best_e1rm"), 0, 2000, 1), "best_e1rm_date": _date(x.get("best_e1rm_date")),
                        "heaviest": _num(x.get("heaviest"), 0, 2000, 2), "heaviest_date": _date(x.get("heaviest_date")),
                        "best_volume": _num(x.get("best_volume"), 0, 10_000_000), "total_reps": _num(x.get("total_reps"), 0, 10_000_000),
                        "total_volume": _num(x.get("total_volume"), 0, 1e10)})
    prs = [{"date": _date(x.get("date")), "ex": clean_text(x.get("ex"), 80), "kind": "weight" if x.get("kind") == "weight" else "e1rm",
            "w": _num(x.get("w"), 0, 2000, 2), "r": _num(x.get("r"), 0, 1000), "e1rm": _num(x.get("e1rm"), 0, 2000, 1)}
           for x in (st.get("prs") or [])[-500:] if isinstance(x, dict) and _date(x.get("date")) and x.get("ex")]
    weeks = []
    for w in (pr.get("weeks") or [])[-520:]:
        if not (isinstance(w, dict) and _date(w.get("week"))):
            continue
        sets = {}
        for k, v in list((w.get("sets") or {}).items())[:30] if isinstance(w.get("sets"), dict) else []:
            if _key(k):
                sets[k] = _num(v, 0, 500, 1)
        g = w.get("groups") if isinstance(w.get("groups"), dict) else {}
        weeks.append({"week": _date(w["week"]), "lv": _num(w.get("lv"), 0, 50), "score": _num(w.get("score"), -1, 5, 3), "sets": sets,
                      "groups": {k: _num(g.get(k), 0, 1000, 1) for k in ("push", "pull", "legs", "core")}})
    mus = {}
    for k, x in list((pr.get("muscles") or {}).items())[:30] if isinstance(pr.get("muscles"), dict) else []:
        if _key(k) and isinstance(x, dict):
            mus[k] = {"level": clean_text(x.get("level"), 20), "level_index": _num(x.get("level_index"), -1, 4),
                      "score": _num(x.get("score"), -1, 5, 3), "e1rm": _num(x.get("e1rm"), 0, 2000, 1), "lift": clean_text(x.get("lift"), 80)}
    ov = pr.get("overall") if isinstance(pr.get("overall"), dict) else {}
    return {"stats": {"workouts": wos, "exercises": exs, "prs": prs},
            "prog": {"overall": {"lv": _num(ov.get("lv"), 0, 50), "tier": clean_text(ov.get("tier"), 20), "score": _num(ov.get("score"), -1, 5, 3)},
                     "weeks": weeks, "muscles": mus, "strongest": _key(pr.get("strongest")) or None, "weakest": _key(pr.get("weakest")) or None}}


def photo_json(r):
    return {"id": r["id"], "kind": r["kind"], "date": r["date"], "lv": r["lv"], "url": media_url(r["file"])}


# ---------------------------------------------------------------- weekly challenges
def _week_key(d):
    """Monday (ISO) of a snapshot's own date string (days[].d, YYYY-MM-DD). Weeks are keyed from those
    local dates and never from epoch milliseconds: a Sunday 23:30 UK workout belongs to the week that
    started six days earlier, and the BST change never moves a workout into another week."""
    try:
        x = date.fromisoformat(str(d or "").strip()[:10])
    except ValueError:
        return ""
    return (x - timedelta(days=x.weekday())).isoformat()


def _week_arg(qs):
    """?week=YYYY-MM-DD -> the Monday of that week; no argument -> this week. Bad values are refused."""
    raw = (qs.get("week") or [""])[0].strip()
    if not raw:
        return _week_key(date.today().isoformat())
    try:
        d = date.fromisoformat(raw)
    except ValueError:
        raise ApiError(400, "week must look like 2026-12-07")
    if not (2000 <= d.year <= 2100):
        raise ApiError(400, "that week is too far away")
    return _week_key(d.isoformat())


CHALLENGE_GROUPS = ("push", "pull", "legs", "core")


def _challenge_scores(prof, week, prev_week):
    """One snapshot, one Monday week: workouts, work sets, whether the streak is intact (trained this
    week and the week before) and balance (the spread between the four group counts for that week,
    lower = more even). Nothing individual leaves here: only these totals."""
    days = prof.get("days") or []
    if not days:
        # snapshot from an older app (no calendar yet): its recent workout cards are all it has
        days = [{"d": w.get("date"), "s": w.get("sets") or 0, "v": w.get("volume") or 0}
                for w in (prof.get("workouts") or []) if isinstance(w, dict)]
    out = {"workouts": 0, "sets": 0, "volume": 0, "streak": False, "balance": None}
    trained_before = False
    for d in days:
        if not isinstance(d, dict):
            continue
        k = _week_key(d.get("d"))
        if k == week:
            out["workouts"] += 1
            out["sets"] += int(_num(d.get("s"), 0, 2000))
            out["volume"] += int(_num(d.get("v"), 0, 10_000_000))
        elif k == prev_week:
            trained_before = True
    out["streak"] = bool(out["workouts"] and trained_before)
    for row in ((prof.get("progress") or {}).get("prog") or {}).get("weeks") or []:
        if isinstance(row, dict) and row.get("week") == week:
            g = row.get("groups") if isinstance(row.get("groups"), dict) else {}
            counts = [int(_num(g.get(k), 0, 1000)) for k in CHALLENGE_GROUPS]
            if sum(counts) >= 6:                       # a quiet week has no spread worth ranking
                out["balance"] = max(counts) - min(counts)
            break
    return out


def _rank(people, key, lowest_first=False):
    """Ids ordered for one metric. Ties keep everyone (the client only shows the top few), and people
    without a score for that metric are left out (sharing off, or nothing logged)."""
    rows = [p for p in people if p.get(key) is not None and (lowest_first or p[key] > 0)]
    rows.sort(key=lambda p: (p[key] if lowest_first else -p[key], p["name"].lower()))
    return [p["id"] for p in rows]


def challenges_for(people, week, me_id):
    """GET /api/challenges payload from me + my friends' latest snapshots. Pure: no DB, no I/O.
    `people` is [(user, profile_or_None), ...]; a profile with shared=False (or no profile at all)
    contributes its name and level only. `week` may be any day of the week."""
    week = _week_key(week) or week
    monday = date.fromisoformat(week)
    out_people, group = [], {"workouts": 0, "sets": 0, "volume": 0}
    for u, prof in people:
        p = {"id": u["id"], "name": clean_text(u.get("name"), 30) or "Athlete",
             "avatar": u.get("avatar"), "lv": _num((prof or {}).get("lv"), 0, 50), "mine": u["id"] == me_id,
             "shared": bool(prof and prof.get("shared") is not False)}
        if p["shared"]:
            s = _challenge_scores(prof, week, (monday - timedelta(days=7)).isoformat())
            p.update(workouts=s["workouts"], sets=s["sets"], streak=s["streak"], balance=s["balance"])
            group["workouts"] += s["workouts"]
            group["sets"] += s["sets"]
            group["volume"] += s["volume"]
        out_people.append(p)
    out_people.sort(key=lambda p: (not p["mine"], p["name"].lower()))     # you first, then by name
    return {"ok": True, "week": week, "prev": (monday - timedelta(days=7)).isoformat(),
            "next": (monday + timedelta(days=7)).isoformat(), "people": out_people,
            "rank": {"workouts": _rank(out_people, "workouts"), "sets": _rank(out_people, "sets"),
                     "streak": [p["id"] for p in out_people if p.get("streak")],
                     "balance": _rank(out_people, "balance", lowest_first=True)},
            "group": group}


def limited(key, kind):
    n, window = RATES[kind]
    now = time.monotonic()
    with _lock:
        q = _hits[kind + key]
        while q and now - q[0] > window:
            q.popleft()
        if len(q) >= n:
            return True
        q.append(now)
        if len(_hits) > 5000:
            for k in [k for k, v in _hits.items() if not v][:2500]:
                del _hits[k]
        return False


def is_owner(con, uid):
    r = con.execute("SELECT v FROM meta WHERE k='owner_id'").fetchone()
    return bool(r) and r[0] == uid


def are_friends(con, a, b):
    return a == b or bool(con.execute("SELECT 1 FROM friends WHERE a=? AND b=?", (a, b)).fetchone())


def user_json(u, me=False):
    out = {"id": u["id"], "name": u["name"], "avatar": media_url(u["avatar"])}
    if "username" in u.keys():
        out["username"] = u["username"]
    if me:
        out["code"] = u["code"]
        out["email"] = u["email"] if "email" in u.keys() else None
        out["email_verified"] = bool(u["email_verified"]) if "email_verified" in u.keys() else False
    return out


def post_json(con, p, viewer):
    likes = con.execute("SELECT COUNT(*) FROM likes WHERE post_id=?", (p["id"],)).fetchone()[0]
    mine = bool(con.execute("SELECT 1 FROM likes WHERE post_id=? AND user_id=?", (p["id"], viewer)).fetchone())
    ncom = con.execute("SELECT COUNT(*) FROM comments WHERE post_id=?", (p["id"],)).fetchone()[0]
    author = con.execute("SELECT * FROM users WHERE id=?", (p["user_id"],)).fetchone()
    return {"id": p["id"], "created": p["created"], "caption": p["caption"],
            "workout": json.loads(p["workout"]) if p["workout"] else None, "photo": media_url(p["photo"]),
            "author": user_json(author), "mine": p["user_id"] == viewer,
            "likes": likes, "liked": mine, "comments": ncom}


# ---------------------------------------------------------------- web push (PWA rest alert)
def clean_subscription(body):
    """{subscription: {endpoint, keys: {p256dh, auth}}} -> cleaned dict, or None. The endpoint must be https on a
    known push service (the server makes a request to it)."""
    b = body if isinstance(body, dict) else {}
    sub = b.get("subscription") if isinstance(b.get("subscription"), dict) else b
    ep = sub.get("endpoint")
    keys = sub.get("keys") if isinstance(sub.get("keys"), dict) else {}
    if not isinstance(ep, str) or len(ep) > 1024:
        return None
    try:
        u = urlsplit(ep)
    except ValueError:
        return None
    host = (u.hostname or "").lower()
    if u.scheme != "https" or not host or not any(host == h or host.endswith("." + h) for h in PUSH_HOSTS):
        return None
    p256 = keys.get("p256dh"); auth = keys.get("auth")
    if not (isinstance(p256, str) and isinstance(auth, str) and re.fullmatch(r"[A-Za-z0-9_\-]{16,200}={0,2}", p256)
            and re.fullmatch(r"[A-Za-z0-9_\-]{8,100}={0,2}", auth)):
        return None
    lang = str(b.get("lang") or "en").strip().lower()[:2]
    return {"endpoint": ep, "p256dh": p256, "auth": auth, "lang": lang if lang in ("en", "it") else "en"}


def rest_push_payload(lang, next_text):
    """The notification for a finished rest. Titles are in the subscription's language; `next` comes from the app
    already in that language (or empty -> the generic line)."""
    it = lang == "it"
    body = (next_text or ("È ora della prossima serie" if it else "Time for your next set"))[:120]
    return {"title": "Recupero finito" if it else "Rest over", "body": body, "tag": "sollevo-rest", "url": "./"}


def send_push(sub, payload):
    """Deliver one web push. Returns (ok, http_status_or_None); 404/410 means the subscription is gone."""
    try:
        from pywebpush import webpush, WebPushException
    except Exception:
        return False, None
    try:
        kw = dict(subscription_info={"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}},
                  data=json.dumps(payload, ensure_ascii=False), vapid_private_key=VAPID_PRIVATE_KEY,
                  vapid_claims={"sub": VAPID_SUBJECT}, ttl=PUSH_TTL)
        try:
            webpush(timeout=10, **kw)
        except TypeError:                    # older pywebpush has no timeout kwarg
            webpush(**kw)
        return True, None
    except Exception as e:
        status = getattr(getattr(e, "response", None), "status_code", None)
        return False, status


def flush_due_rest(now=None, sender=None):
    """Send the push for every rest that is over (one shot), dropping subscriptions the push service rejected."""
    now = now_ms() if now is None else now
    sender = sender or send_push
    with _db_lock:
        con = db()
        try:
            due = [dict(r) for r in con.execute("SELECT r.* FROM rest_due r JOIN users u ON u.id = r.user_id WHERE r.until <= ?",
                                                 (now,)).fetchall()]
        finally:
            con.close()
    for r in due:
        con = db()
        try:
            subs = [dict(x) for x in con.execute("SELECT * FROM push_subs WHERE user_id=?", (r["user_id"],)).fetchall()]
        finally:
            con.close()
        gone = []
        for s in subs:
            payload = rest_push_payload(s["lang"], r["next"])     # each device in its own language
            ok, status = sender(s, payload)
            if not ok and status in (404, 410):
                gone.append(s["id"])
        with _db_lock:
            con = db()
            try:
                con.execute("DELETE FROM rest_due WHERE user_id=? AND until=?", (r["user_id"], r["until"]))
                for sid in gone:
                    con.execute("DELETE FROM push_subs WHERE id=?", (sid,))
            finally:
                con.close()


def push_loop():
    while True:
        try:
            flush_due_rest()
        except Exception as e:
            sys.stderr.write("push loop: %r\n" % (e,))
        time.sleep(1)


# ---------------------------------------------------------------- HTTP
class ApiError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code, self.msg = code, msg


class Handler(BaseHTTPRequestHandler):
    server_version = "gym-social"
    sys_version = ""
    protocol_version = "HTTP/1.1"

    def parse_request(self):
        ok = super().parse_request()
        if ok and (self.path == PREFIX or self.path.startswith(PREFIX + "/")):
            self.path = self.path[len(PREFIX):] or "/"
        return ok

    def log_message(self, *a):
        pass

    def _ip(self):
        # The LAST X-Forwarded-For entry is the one our own proxy (Tailscale Funnel) added; earlier entries
        # come from the client and are trivially spoofed, which would let anyone dodge the rate limits.
        return (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[-1].strip()

    def _cors(self):
        origin = self.headers.get("Origin", "")
        if origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _send(self, code, obj):
        if code >= 400:
            sys.stderr.write("%s %s %s -> %d %s\n" % (self._ip(), self.command, self.path.split("?")[0], code, obj.get("error", "")))
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _body(self, limit):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ApiError(400, "bad Content-Length")
        if n < 0:                              # rfile.read(-1) would read to EOF, past every size cap
            raise ApiError(400, "bad Content-Length")
        if n > limit:
            raise ApiError(413, "too large")
        return self.rfile.read(n) if n else b""

    def _proxy(self, method, upstream_path, query):
        """Forward one call to the owner's private gym server (watch live link). Owner-only; the private
        server has no login of its own and is never exposed directly."""
        import urllib.error
        import urllib.request
        body = self._body(MAX_SYNC_JSON) if method == "POST" else None
        req = urllib.request.Request(OWNER_UPSTREAM + upstream_path + ("?" + query if query else ""), data=body, method=method,
                                     headers={"Content-Type": "application/json"} if body is not None else {})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            try:
                return e.code, json.loads(e.read() or b"{}")
            except ValueError:
                raise ApiError(e.code, "server error")
        except (urllib.error.URLError, TimeoutError, ValueError):
            raise ApiError(502, "your server is unreachable")

    def _json(self, limit=MAX_JSON):
        try:
            v = json.loads(self._body(limit) or b"{}")
            return v if isinstance(v, dict) else {}
        except ValueError:
            raise ApiError(400, "bad JSON")

    def _user(self, con):
        m = re.match(r"Bearer\s+(\S+)", self.headers.get("Authorization", ""))
        if not m:
            raise ApiError(401, "sign in first")
        th = hashlib.sha256(m.group(1).encode()).hexdigest()
        u = con.execute("SELECT * FROM users WHERE token_hash=?", (th,)).fetchone()
        if not u:
            s = con.execute("SELECT * FROM sessions WHERE token_hash=?", (th,)).fetchone()
            if s:
                u = con.execute("SELECT * FROM users WHERE id=?", (s["user_id"],)).fetchone()
                con.execute("UPDATE sessions SET last_seen=? WHERE id=?", (now_ms(), s["id"]))
        if not u:
            raise ApiError(401, "unknown account")
        if not u["last_seen"] or now_ms() - u["last_seen"] > 3600_000:
            con.execute("UPDATE users SET last_seen=? WHERE id=?", (now_ms(), u["id"]))
        return u

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def _dispatch(self, method):
        url = urlparse(self.path)
        path, qs = url.path.rstrip("/") or "/", parse_qs(url.query)
        try:
            if method == "GET" and path.startswith("/media/"):
                return self._media(path[7:], qs)
            if method == "GET" and path == "/health":
                return self._send(200, {"ok": True})
            kind = "read" if method == "GET" else ("upload" if method == "PUT" else "write")
            if path in ("/api/register", "/api/recover"):
                kind = "register"
            elif path.startswith("/api/auth/"):
                kind = "auth"
            if limited(self._ip(), kind):
                raise ApiError(429, "slow down")
            ps = re.fullmatch(r"(?:/gs)?/api/owner/srv/([a-z]+)", path)
            if ps:                              # long-polls: authenticate under the lock, forward OUTSIDE it
                with _db_lock:
                    con = db()
                    try:
                        owner_ok = is_owner(con, self._user(con)["id"])
                    finally:
                        con.close()
                if not owner_ok:
                    raise ApiError(403, "owner only")
                if not OWNER_UPSTREAM or ps.group(1) not in OWNER_SRV or method not in ("GET", "POST"):
                    raise ApiError(404, "not found")
                code, obj = self._proxy(method, "/api/gym/" + ps.group(1), url.query)
                return self._send(code, obj)
            with _db_lock:                      # SQLite + tiny traffic: one writer at a time is plenty
                con = db()
                try:
                    con.execute("BEGIN IMMEDIATE")
                    code, obj = self._route(con, method, path, qs)
                    con.execute("COMMIT")
                except BaseException:
                    con.execute("ROLLBACK")
                    raise
                finally:
                    con.close()
            self._send(code, obj)
        except ApiError as e:
            self._send(e.code, {"ok": False, "error": e.msg})
        except Exception as e:  # never leak a traceback to the client
            sys.stderr.write("ERROR %s %s: %r\n" % (method, path, e))
            self._send(500, {"ok": False, "error": "server error"})

    def _media(self, name, qs):
        if not re.fullmatch(r"[0-9a-f]{32}\.jpg", name):
            raise ApiError(404, "not found")
        try:
            exp, sig = int(qs.get("e", ["0"])[0]), qs.get("s", [""])[0]
        except ValueError:
            raise ApiError(403, "bad link")
        if exp < time.time() or not hmac.compare_digest(sig, sign(name, exp)):
            raise ApiError(403, "link expired")
        p = MEDIA / name
        if not p.exists():
            raise ApiError(404, "not found")
        data = p.read_bytes()
        self.send_response(200)
        self._cors()
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "private, max-age=3600")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    # ------------------------------------------------------------ routes
    def _route(self, con, method, path, qs):
        if method == "POST" and path == "/api/register":
            name = clean_text(self._json().get("name"), 30)
            if not name:
                raise ApiError(400, "pick a name")
            token = secrets.token_urlsafe(32)
            uid = secrets.token_hex(8)
            con.execute("INSERT INTO users (id, token_hash, name, code, created, last_seen) VALUES (?,?,?,?,?,?)",
                        (uid, hashlib.sha256(token.encode()).hexdigest(), name, new_code(con), now_ms(), now_ms()))
            return 200, {"ok": True, "token": token,
                         "me": user_json(con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone(), me=True)}

        if method == "POST" and path == "/api/recover":
            key = re.sub(r"[^A-Z0-9]", "", str(self._json().get("key") or "").upper())
            u = con.execute("SELECT * FROM users WHERE recovery_hash=?", (hashlib.sha256(key.encode()).hexdigest(),)).fetchone() if len(key) >= 20 else None
            if not u:
                raise ApiError(404, "that recovery key isn't right")
            token = secrets.token_urlsafe(32)          # new login for this device; friends, posts and profile are untouched
            con.execute("UPDATE users SET token_hash=?, last_seen=? WHERE id=?", (hashlib.sha256(token.encode()).hexdigest(), now_ms(), u["id"]))
            return 200, {"ok": True, "token": token, "me": user_json(con.execute("SELECT * FROM users WHERE id=?", (u["id"],)).fetchone(), me=True)}

        # ---------------------------------------------------------- email sign-in (one-time code)
        if method == "POST" and path == "/api/auth/start":
            b = self._json()
            email = normalize_email(b.get("email"))
            if not email:
                raise ApiError(400, "enter a valid email address")
            if limited(email, "auth_email"):
                raise ApiError(429, "too many codes for this address — try again in a few minutes")
            u = con.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
            code = issue_code(con, email, u["id"] if u else None, "login" if u else "signup",
                              clean_text(b.get("name"), 30) or None)
            sent = send_mail(email, *mail_text("login", code, b.get("lang")))
            if not sent and not AUTH_DEBUG:
                raise ApiError(502, "couldn't send the email — try again")
            out = {"ok": True, "sent": True}          # same response whether the address is known or not
            if AUTH_DEBUG:
                out["dev_code"] = code
            return 200, out

        if method == "POST" and path == "/api/auth/verify":
            b = self._json()
            email = normalize_email(b.get("email"))
            code = re.sub(r"\D", "", str(b.get("code") or ""))[:6]
            if not email or len(code) != 6:
                raise ApiError(400, "enter the 6-digit code from the email")
            row = con.execute("SELECT * FROM auth_codes WHERE email=? AND purpose IN ('login','signup') "
                              "AND used=0 ORDER BY created DESC LIMIT 1", (email,)).fetchone()
            code_ok(con, row, code)
            u = con.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
            created = u is None
            if u:
                con.execute("UPDATE users SET email_verified=1 WHERE id=?", (u["id"],))
                uid = u["id"]
            else:
                name = clean_text(b.get("name") or (row["name"] if row else "") or "Athlete", 30) or "Athlete"
                uid = secrets.token_hex(8)
                con.execute("INSERT INTO users (id, token_hash, name, code, created, last_seen, email, email_verified) "
                            "VALUES (?,?,?,?,?,?,?,1)",
                            (uid, token_hash(new_token()), name, new_code(con), now_ms(), now_ms(), email))
            token = make_session(con, uid, "web")
            return 200, {"ok": True, "token": token, "created": created,
                         "me": user_json(con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone(), me=True)}

        if method == "POST" and path == "/api/auth/device/redeem":
            raw = re.sub(r"[^A-Z0-9]", "", str(self._json().get("code") or "").upper())
            if len(raw) != 8:
                raise ApiError(400, "enter the 8-character code from the app")
            match = None
            for r in con.execute("SELECT * FROM auth_codes WHERE purpose='device' AND used=0 AND expires>?",
                                 (now_ms(),)).fetchall():
                if hmac.compare_digest(r["code_hash"], token_hash(raw)):
                    match = r
                    break
            if not match:
                raise ApiError(400, "that code isn't right or has expired")
            con.execute("UPDATE auth_codes SET used=1 WHERE id=?", (match["id"],))
            u = con.execute("SELECT * FROM users WHERE id=?", (match["user_id"],)).fetchone()
            token = make_session(con, u["id"], "web")
            return 200, {"ok": True, "token": token, "me": user_json(u, me=True)}

        me = self._user(con)
        uid = me["id"]
        reload_me = lambda: user_json(con.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone(), me=True)

        # ---------------------------------------------------------- account: username, email link, sessions, backup
        if method == "POST" and path == "/api/auth/logout":
            m = re.match(r"Bearer\s+(\S+)", self.headers.get("Authorization", ""))
            if m:
                con.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash(m.group(1)),))
            return 200, {"ok": True}

        if method == "POST" and path == "/api/auth/device":
            raw = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
            con.execute("INSERT INTO auth_codes VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (secrets.token_hex(8), "", uid, "device", token_hash(raw), None,
                         now_ms(), now_ms() + DEVICE_CODE_TTL, 0, 0))
            return 200, {"ok": True, "code": raw[:4] + "-" + raw[4:], "expires": now_ms() + DEVICE_CODE_TTL}

        if method == "POST" and path == "/api/auth/link":
            b = self._json()
            email = normalize_email(b.get("email"))
            if not email:
                raise ApiError(400, "enter a valid email address")
            if limited(email, "auth_email"):
                raise ApiError(429, "too many codes for this address — try again in a few minutes")
            other = con.execute("SELECT * FROM users WHERE email=? AND id<>?", (email, uid)).fetchone()
            if other:
                raise ApiError(409, "that email is already used by another account")
            code = issue_code(con, email, uid, "link")
            if not send_mail(email, *mail_text("link", code, b.get("lang"))) and not AUTH_DEBUG:
                raise ApiError(502, "couldn't send the email — try again")
            out = {"ok": True, "sent": True}
            if AUTH_DEBUG:
                out["dev_code"] = code
            return 200, out

        if method == "POST" and path == "/api/auth/link/verify":
            b = self._json()
            email = normalize_email(b.get("email"))
            code = re.sub(r"\D", "", str(b.get("code") or ""))[:6]
            if not email or len(code) != 6:
                raise ApiError(400, "enter the 6-digit code from the email")
            other = con.execute("SELECT * FROM users WHERE email=? AND id<>?", (email, uid)).fetchone()
            if other:
                raise ApiError(409, "that email is already used by another account")
            row = code_row(con, email, "link")
            if row and row["user_id"] != uid:
                raise ApiError(400, "that code isn't for this account")
            code_ok(con, row, code)
            con.execute("UPDATE users SET email=?, email_verified=1 WHERE id=?", (email, uid))
            return 200, {"ok": True, "me": reload_me()}

        if method == "POST" and path == "/api/me/username":
            username = normalize_username(self._json().get("username"))
            if not username:
                raise ApiError(400, "use 3–20 letters, numbers or underscores")
            other = con.execute("SELECT 1 FROM users WHERE username=? AND id<>?", (username, uid)).fetchone()
            if other:
                raise ApiError(409, "that username is taken")
            con.execute("UPDATE users SET username=? WHERE id=?", (username, uid))
            return 200, {"ok": True, "me": reload_me()}

        if path == "/api/me/backup":
            if method == "PUT":
                blob = self._json(MAX_BACKUP).get("blob")
                if not isinstance(blob, str) or len(blob) < 20:
                    raise ApiError(400, "empty backup")
                if len(blob) > MAX_BACKUP:
                    raise ApiError(413, "backup too large")
                con.execute("INSERT INTO backups VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET "
                            "blob=excluded.blob, size=excluded.size, updated=excluded.updated",
                            (uid, blob, len(blob), now_ms()))
                return 200, {"ok": True, "size": len(blob)}
            if method == "GET":
                r = con.execute("SELECT * FROM backups WHERE user_id=?", (uid,)).fetchone()
                if not r:
                    raise ApiError(404, "no backup yet")
                return 200, {"ok": True, "blob": r["blob"], "size": r["size"], "updated": r["updated"]}
            if method == "DELETE":
                con.execute("DELETE FROM backups WHERE user_id=?", (uid,))
                return 200, {"ok": True}

        if path == "/api/me/push":
            nsubs = con.execute("SELECT COUNT(*) FROM push_subs WHERE user_id=?", (uid,)).fetchone()[0]
            if method == "GET":
                return 200, {"ok": True, "enabled": PUSH_ENABLED, "key": VAPID_PUBLIC_KEY if PUSH_ENABLED else "", "subs": nsubs}
            if method == "POST":
                if not PUSH_ENABLED:
                    raise ApiError(503, "push is not set up on the server")
                sub = clean_subscription(self._json())
                if not sub:
                    raise ApiError(400, "unsupported push service")
                con.execute("INSERT INTO push_subs (id, user_id, endpoint, p256dh, auth, lang, created) VALUES (?,?,?,?,?,?,?) "
                            "ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, p256dh=excluded.p256dh, "
                            "auth=excluded.auth, lang=excluded.lang",
                            (secrets.token_hex(8), uid, sub["endpoint"], sub["p256dh"], sub["auth"], sub["lang"], now_ms()))
                olds = con.execute("SELECT id FROM push_subs WHERE user_id=? ORDER BY created DESC LIMIT -1 OFFSET 10", (uid,)).fetchall()
                for o in olds:
                    con.execute("DELETE FROM push_subs WHERE id=?", (o["id"],))        # keep the 10 newest devices
                return 200, {"ok": True, "subs": con.execute("SELECT COUNT(*) FROM push_subs WHERE user_id=?", (uid,)).fetchone()[0]}
            if method == "DELETE":
                ep = self._json().get("endpoint")
                if isinstance(ep, str) and ep:
                    con.execute("DELETE FROM push_subs WHERE user_id=? AND endpoint=?", (uid, ep))
                return 200, {"ok": True, "subs": con.execute("SELECT COUNT(*) FROM push_subs WHERE user_id=?", (uid,)).fetchone()[0]}
            raise ApiError(405, "method not allowed")
        if path == "/api/me/rest":
            if method not in ("POST", "DELETE"):
                raise ApiError(405, "method not allowed")
            b = self._json() if method == "POST" else {}
            if method == "DELETE" or not (b.get("until") or 0):
                con.execute("DELETE FROM rest_due WHERE user_id=?", (uid,))
                return 200, {"ok": True, "scheduled": False}
            if method == "POST":
                until = b.get("until")
                if not isinstance(until, (int, float)) or isinstance(until, bool):
                    raise ApiError(400, "bad rest time")
                now = now_ms()
                until = int(until)
                nxt = clean_text(b.get("next"), 80)
                nsubs = con.execute("SELECT COUNT(*) FROM push_subs WHERE user_id=?", (uid,)).fetchone()[0]
                if not PUSH_ENABLED or not nsubs or until <= now or until > now + REST_MAX_AHEAD:
                    con.execute("DELETE FROM rest_due WHERE user_id=?", (uid,))
                    return 200, {"ok": True, "scheduled": False}
                con.execute("INSERT INTO rest_due (user_id, until, next, updated) VALUES (?,?,?,?) ON CONFLICT(user_id) "
                            "DO UPDATE SET until=excluded.until, next=excluded.next, updated=excluded.updated",
                            (uid, until, nxt, now))
                return 200, {"ok": True, "scheduled": True, "until": until}
            raise ApiError(405, "method not allowed")
        if path == "/api/me":
            if method == "GET":
                out = {"ok": True, "me": user_json(me, me=True)}
                br = con.execute("SELECT updated FROM backups WHERE user_id=?", (uid,)).fetchone()
                out["me"]["hasBackup"] = bool(br)
                out["me"]["backupUpdated"] = br["updated"] if br else None
                if is_owner(con, uid):
                    out["owner"] = True
                    out["dashboard_url"] = DASHBOARD_URL
                return 200, out
            if method == "POST":
                name = clean_text(self._json().get("name"), 30)
                if not name:
                    raise ApiError(400, "pick a name")
                con.execute("UPDATE users SET name=? WHERE id=?", (name, uid))
                return 200, {"ok": True, "me": reload_me()}
            if method == "DELETE":
                files = [r[0] for r in con.execute("SELECT photo FROM posts WHERE user_id=?", (uid,))] + [me["avatar"]]
                files += [r[0] for r in con.execute("SELECT file FROM photos WHERE user_id=?", (uid,))]
                con.execute("DELETE FROM users WHERE id=?", (uid,))           # cascades to everything
                for f in files:
                    drop_media(f)
                return 200, {"ok": True}
        if method == "PUT" and path == "/api/me/avatar":
            if media_bytes_used() > MEDIA_CAP:
                raise ApiError(507, "photo storage is full")
            try:
                name = save_image(self._body(MAX_IMAGE), AVATAR_PX, square=True)
            except ValueError as e:
                raise ApiError(400, str(e))
            con.execute("UPDATE users SET avatar=? WHERE id=?", (name, uid))
            drop_media(me["avatar"])
            return 200, {"ok": True, "me": reload_me()}
        if path == "/api/owner/sessions":
            if not is_owner(con, uid):
                raise ApiError(403, "owner only")
            f = DATA / "owner_sessions.json"
            if method == "PUT":
                body = self._json(MAX_SYNC_JSON)
                sess = [x for x in (body.get("sessions") or []) if isinstance(x, dict)][:5000]
                gone = [int(x) for x in (body.get("deleted") or []) if isinstance(x, (int, float)) and not isinstance(x, bool) and x > 0][:5000]
                tmp = f.with_suffix(".tmp"); tmp.write_text(json.dumps({"updated": now_ms(), "sessions": sess, "deleted": gone})); tmp.replace(f)
                return 200, {"ok": True, "count": len(sess)}
            if method == "GET":
                return 200, {"ok": True, "sessions": json.loads(f.read_text())["sessions"] if f.exists() else []}
        if method == "POST" and path == "/api/me/recovery":
            raw = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(20))
            con.execute("UPDATE users SET recovery_hash=? WHERE id=?", (hashlib.sha256(raw.encode()).hexdigest(), uid))
            return 200, {"ok": True, "key": "-".join(raw[i:i + 5] for i in range(0, 20, 5))}
        if path == "/api/me/photos" and method == "GET":
            rows = con.execute("SELECT * FROM photos WHERE user_id=? ORDER BY date DESC, created DESC", (uid,))
            return 200, {"ok": True, "photos": [photo_json(r) for r in rows]}
        if path == "/api/me/photos" and method == "PUT":
            kind = "character" if (qs.get("kind") or [""])[0] == "character" else "progress"
            date = _date((qs.get("date") or [""])[0]) or time.strftime("%Y-%m-%d")
            try:
                lv = max(0, min(50, int((qs.get("lv") or ["0"])[0])))
            except ValueError:
                lv = 0
            if con.execute("SELECT COUNT(*) FROM photos WHERE user_id=?", (uid,)).fetchone()[0] >= MAX_PHOTOS_PER_USER:
                raise ApiError(400, "too many public photos; make some private first")
            if media_bytes_used() > MEDIA_CAP:
                raise ApiError(507, "photo storage is full")
            try:
                name = save_image(self._body(MAX_IMAGE), PROFILE_PHOTO_PX)     # re-encoded: EXIF/GPS gone
            except ValueError as e:
                raise ApiError(400, str(e))
            pid = secrets.token_hex(8)
            con.execute("INSERT INTO photos VALUES (?,?,?,?,?,?,?)", (pid, uid, kind, date, lv, name, now_ms()))
            return 200, {"ok": True, "photo": photo_json(con.execute("SELECT * FROM photos WHERE id=?", (pid,)).fetchone())}
        m = re.fullmatch(r"/api/me/photos/([0-9a-f]{16})", path)
        if m and method == "DELETE":
            r = con.execute("SELECT * FROM photos WHERE id=? AND user_id=?", (m.group(1), uid)).fetchone()
            if r:
                con.execute("DELETE FROM photos WHERE id=?", (r["id"],))
                drop_media(r["file"])
            return 200, {"ok": True, "deleted": bool(r)}
        if path == "/api/me/photos/keep" and method == "POST":
            keep = {str(x) for x in (self._json().get("ids") or [])[:MAX_PHOTOS_PER_USER] if isinstance(x, str)}
            gone = [r for r in con.execute("SELECT * FROM photos WHERE user_id=?", (uid,)) if r["id"] not in keep]
            for r in gone:
                con.execute("DELETE FROM photos WHERE id=?", (r["id"],))
                drop_media(r["file"])
            return 200, {"ok": True, "removed": len(gone)}
        if path == "/api/me/profile":
            if method == "PUT":
                prof = clean_profile(self._json(MAX_PROFILE_JSON))
                if len(json.dumps(prof)) > MAX_PROFILE_JSON:
                    raise ApiError(413, "snapshot too large")
                con.execute("INSERT INTO profiles VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated=excluded.updated",
                            (uid, json.dumps(prof), now_ms()))
                return 200, {"ok": True}
            if method == "DELETE":
                con.execute("DELETE FROM profiles WHERE user_id=?", (uid,))
                return 200, {"ok": True}
        m = re.fullmatch(r"/api/users/([0-9a-f]{16})", path)
        if m and method == "GET":
            u = con.execute("SELECT * FROM users WHERE id=?", (m.group(1),)).fetchone()
            if not u or not are_friends(con, uid, u["id"]):
                raise ApiError(404, "profile not found")
            row = con.execute("SELECT data, updated FROM profiles WHERE user_id=?", (u["id"],)).fetchone()
            nposts = con.execute("SELECT COUNT(*) FROM posts WHERE user_id=?", (u["id"],)).fetchone()[0]
            photos = [photo_json(r) for r in con.execute("SELECT * FROM photos WHERE user_id=? ORDER BY date DESC, created DESC", (u["id"],))]
            prof = json.loads(row["data"]) if row else None
            if prof and not prof.get("days") and prof.get("workouts"):
                # snapshot from an older app (no calendar data yet): show what it does have on the calendar until they update
                prof["days"] = [{"d": w["date"], "t": w.get("title") or "Workout", "m": w.get("minutes") or 0,
                                 "v": w.get("volume") or 0, "s": w.get("sets") or 0}
                                for w in prof["workouts"] if w.get("date")]
            keys = {w.get("k") for w in ((prof or {}).get("workouts") or []) if w.get("k")}
            return 200, {"ok": True, "user": user_json(u), "mine": u["id"] == uid, "posts": nposts,
                         "profile": prof, "updated": row["updated"] if row else None,
                         "photos": photos, "reactions": reactions_on(con, u["id"], uid, keys)}
        m = re.fullmatch(r"/api/users/([0-9a-f]{16})/react", path)
        if m and method == "POST":
            to = m.group(1)
            if to == uid:
                raise ApiError(400, "you can't react to your own workout")
            if not are_friends(con, uid, to):
                raise ApiError(404, "profile not found")
            b = self._json()
            k, ex, kind = str(b.get("k") or ""), clean_text(b.get("ex"), 60), str(b.get("kind") or "")
            if kind not in REACTION_KINDS:
                raise ApiError(400, "unknown reaction")
            row = con.execute("SELECT data FROM profiles WHERE user_id=?", (to,)).fetchone()
            card = next((w for w in (json.loads(row["data"]).get("workouts") or []) if w.get("k") == k), None) if row and k else None
            if not card:
                raise ApiError(404, "workout not found")
            if ex and ex not in {x.get("n") for x in (card.get("ex") or [])}:
                raise ApiError(404, "exercise not found in that workout")
            key = (to, uid, k, ex, kind)
            if con.execute("SELECT 1 FROM reactions WHERE to_user=? AND from_user=? AND wk=? AND ex=? AND kind=?", key).fetchone():
                con.execute("DELETE FROM reactions WHERE to_user=? AND from_user=? AND wk=? AND ex=? AND kind=?", key); on = False
            else:
                con.execute("INSERT INTO reactions VALUES (?,?,?,?,?,?)", key + (now_ms(),)); on = True
            con.execute("DELETE FROM reactions WHERE to_user=? AND created<?", (to, now_ms() - REACTION_DAYS * 86400000))
            return 200, {"ok": True, "on": on, "reactions": reactions_on(con, to, uid, {k})}
        if method == "GET" and path == "/api/me/reactions":
            return 200, {"ok": True, "reactions": [dict(r, mine=False) for r in reactions_on(con, uid, uid)]}
        if method == "POST" and path == "/api/me/code":
            con.execute("UPDATE users SET code=? WHERE id=?", (new_code(con), uid))
            return 200, {"ok": True, "me": reload_me()}

        if path == "/api/friends":
            if method == "GET":
                rows = con.execute("SELECT u.* FROM friends f JOIN users u ON u.id=f.b WHERE f.a=? ORDER BY u.name COLLATE NOCASE", (uid,))
                return 200, {"ok": True, "friends": [user_json(r) for r in rows]}
            if method == "POST":
                b = self._json()
                code = norm_code(b.get("code"))
                uname = normalize_username(b.get("username"))
                if uname:
                    other = con.execute("SELECT * FROM users WHERE username=?", (uname,)).fetchone()
                else:
                    other = con.execute("SELECT * FROM users WHERE code=?", (code,)).fetchone() if code else None
                if not other:
                    raise ApiError(404, "no one has that friend code or username")
                if other["id"] == uid:
                    raise ApiError(400, "that's your own code")
                t = now_ms()
                con.execute("INSERT OR IGNORE INTO friends VALUES (?,?,?)", (uid, other["id"], t))
                con.execute("INSERT OR IGNORE INTO friends VALUES (?,?,?)", (other["id"], uid, t))
                return 200, {"ok": True, "friend": user_json(other)}
        m = re.fullmatch(r"/api/friends/([0-9a-f]{16})", path)
        if m and method == "DELETE":
            con.execute("DELETE FROM friends WHERE (a=? AND b=?) OR (a=? AND b=?)", (uid, m.group(1), m.group(1), uid))
            con.execute("DELETE FROM reactions WHERE (to_user=? AND from_user=?) OR (to_user=? AND from_user=?)", (uid, m.group(1), m.group(1), uid))
            return 200, {"ok": True}

        if method == "POST" and path == "/api/posts":
            if con.execute("SELECT COUNT(*) FROM posts WHERE user_id=?", (uid,)).fetchone()[0] >= MAX_POSTS_PER_USER:
                raise ApiError(400, "post limit reached; delete some old posts")
            b = self._json()
            caption = clean_text(b.get("caption"), 500, multiline=True)
            workout = clean_workout(b.get("workout"))
            if not caption and not workout:
                raise ApiError(400, "nothing to post")
            pid = secrets.token_hex(8)
            con.execute("INSERT INTO posts (id, user_id, created, caption, workout) VALUES (?,?,?,?,?)",
                        (pid, uid, now_ms(), caption, json.dumps(workout) if workout else None))
            return 200, {"ok": True, "post": post_json(con, con.execute("SELECT * FROM posts WHERE id=?", (pid,)).fetchone(), uid)}

        m = re.fullmatch(r"/api/posts/([0-9a-f]{16})(/photo|/like|/comments)?", path)
        if m:
            p = con.execute("SELECT * FROM posts WHERE id=?", (m.group(1),)).fetchone()
            if not p or not are_friends(con, uid, p["user_id"]):
                raise ApiError(404, "post not found")
            sub = m.group(2)
            if sub is None and method == "DELETE":
                if p["user_id"] != uid:
                    raise ApiError(403, "not your post")
                con.execute("DELETE FROM posts WHERE id=?", (p["id"],))
                drop_media(p["photo"])
                return 200, {"ok": True}
            if sub == "/photo" and method == "PUT":
                if p["user_id"] != uid:
                    raise ApiError(403, "not your post")
                if media_bytes_used() > MEDIA_CAP:
                    raise ApiError(507, "photo storage is full")
                try:
                    name = save_image(self._body(MAX_IMAGE), PHOTO_PX)
                except ValueError as e:
                    raise ApiError(400, str(e))
                con.execute("UPDATE posts SET photo=? WHERE id=?", (name, p["id"]))
                drop_media(p["photo"])
                return 200, {"ok": True, "post": post_json(con, con.execute("SELECT * FROM posts WHERE id=?", (p["id"],)).fetchone(), uid)}
            if sub == "/like" and method == "POST":
                if con.execute("SELECT 1 FROM likes WHERE post_id=? AND user_id=?", (p["id"], uid)).fetchone():
                    con.execute("DELETE FROM likes WHERE post_id=? AND user_id=?", (p["id"], uid)); liked = False
                else:
                    con.execute("INSERT INTO likes VALUES (?,?,?)", (p["id"], uid, now_ms())); liked = True
                n = con.execute("SELECT COUNT(*) FROM likes WHERE post_id=?", (p["id"],)).fetchone()[0]
                return 200, {"ok": True, "liked": liked, "likes": n}
            if sub == "/comments":
                if method == "GET":
                    rows = con.execute("SELECT c.*, u.name, u.avatar FROM comments c JOIN users u ON u.id=c.user_id "
                                       "WHERE c.post_id=? ORDER BY c.created", (p["id"],))
                    return 200, {"ok": True, "comments": [
                        {"id": r["id"], "text": r["text"], "created": r["created"],
                         "author": {"id": r["user_id"], "name": r["name"], "avatar": media_url(r["avatar"])},
                         "mine": r["user_id"] == uid, "can_delete": r["user_id"] == uid or p["user_id"] == uid} for r in rows]}
                if method == "POST":
                    text = clean_text(self._json().get("text"), 300, multiline=True)
                    if not text:
                        raise ApiError(400, "write something")
                    cid = secrets.token_hex(8)
                    con.execute("INSERT INTO comments VALUES (?,?,?,?,?)", (cid, p["id"], uid, now_ms(), text))
                    return 200, {"ok": True, "comment": {"id": cid, "text": text, "created": now_ms(),
                                                         "author": user_json(me), "mine": True, "can_delete": True}}
        m = re.fullmatch(r"/api/comments/([0-9a-f]{16})", path)
        if m and method == "DELETE":
            c = con.execute("SELECT c.user_id, p.user_id AS owner FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.id=?",
                            (m.group(1),)).fetchone()
            if not c or uid not in (c["user_id"], c["owner"]):
                raise ApiError(404, "comment not found")
            con.execute("DELETE FROM comments WHERE id=?", (m.group(1),))
            return 200, {"ok": True}

        if method == "GET" and path == "/api/feed":
            try:
                before = int(qs.get("before", [str(now_ms() + 1)])[0])
            except ValueError:
                before = now_ms() + 1
            rows = con.execute(
                "SELECT * FROM posts WHERE created < ? AND (user_id=? OR user_id IN (SELECT b FROM friends WHERE a=?)) "
                "ORDER BY created DESC LIMIT ?", (before, uid, uid, FEED_PAGE)).fetchall()
            return 200, {"ok": True, "posts": [post_json(con, r, uid) for r in rows]}

        if method == "GET" and path == "/api/challenges":
            # me + my friends only, straight from the latest snapshots: no new table, no history
            week = _week_arg(qs)
            rows = con.execute("SELECT u.id, u.name, u.avatar, p.data FROM users u "
                               "LEFT JOIN profiles p ON p.user_id = u.id "
                               "WHERE u.id = ? OR u.id IN (SELECT b FROM friends WHERE a = ?) "
                               "ORDER BY u.name COLLATE NOCASE", (uid, uid)).fetchall()
            people = [({"id": r["id"], "name": r["name"], "avatar": media_url(r["avatar"])},
                       json.loads(r["data"]) if r["data"] else None) for r in rows]
            return 200, challenges_for(people, week, uid)

        raise ApiError(404, "not found")


MEDIA_KEY = b""


def main():
    global MEDIA_KEY
    init_db()
    MEDIA_KEY = media_key()
    if PUSH_ENABLED:
        threading.Thread(target=push_loop, name="rest-push", daemon=True).start()
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    srv.daemon_threads = True
    print("gym-social on :%d (data %s)" % (PORT, DATA), flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
