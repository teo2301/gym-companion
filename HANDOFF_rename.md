# HANDOFF — rename Gym Companion → Sollevo (display name only)

**Task:** replace every user-visible "Gym Companion" with **"Sollevo"**. Nothing that identifies
storage, installs, or URLs may change. Branch: `rename/sollevo` (worktree `/mnt/ssdstorage/share/gym-companion.rename`).

**Why a script and not a one-off diff:** the overnight branch (`/mnt/ssdstorage/share/gym-companion/.overnight`,
phases B..NAV) is merged into `main` *after* this branch. Its new files will also contain "Gym Companion",
so after that merge we re-run the same script instead of resolving merge conflicts. Keep it idempotent.

## Method

1. Write `tools/rename_brand.py`:
   - `--check` → exit 0 if no renamable occurrences left, 1 otherwise, list what is left.
   - `--apply` → apply, print per-file counts.
   - Idempotent: running twice changes nothing.
2. Apply it, then commit (`rename: Sollevo display name`) plus the script in a second-or-same commit.

## In scope (rename "Gym Companion" → "Sollevo", and `"short_name":"Gym"` → `"Sollevo"`)

- `docs/**` (app + public site, incl. `index.html`, `manifest.json`, `sw-public.js`, all `*.js`/`*.css` header comments)
- `tools/site/**` (source of the pages copied into `docs/`; keep both in step)
- `android/app/src/main/AndroidManifest.xml` (`android:label`)
- `android/**/src/main/**` Kotlin/Java UI strings and comments (`MainActivity.kt`, `Store.kt`)
- Root docs: `README.md`, `AGENTS.md`, `CHANGELOG.md`, `ROADMAP.md`, `HANDOFF*.md`, `PLAN_features.md`
- `server/social.py` docstring + mail subjects ("Your Sollevo code", "Confirm your Sollevo email")
- `docker-compose.yml` comment, `tools/e2e.py` expectation strings, `tools/test_nav.js` header

## Out of scope — DO NOT CHANGE (each one breaks something)

| Thing | Where | Why |
|---|---|---|
| `DB_NAME = 'gym-companion'` and its IndexedDB comment | `docs/gymstore.js:2,8` | renamed DB = every user's history looks deleted |
| `'gym-companion-1'` appVersion fallback | `docs/gymstore.js:682` | backup/version metadata |
| `INVITE_URL` / `github.io/gym-companion` / `github.com/teo2301/gym-companion` | `docs/*`, `README.md`, `server/admin.py`, `server/test_social.py`, `tools/*` | Pages URLs do not redirect; keep `gym-companion` paths for now |
| Release asset names `gym-companion[-watch][-$VERSION].apk` | `tools/build.sh` | existing download links + updater feed |
| `~/.config/gym-companion/` paths | `tools/build.sh` | on-disk config |
| `gym-public-<hash>` cache name | `docs/sw-public.js` | forces a full re-cache/stale-chunk risk mid-flight |
| `com.riccioserver.gymwatch`, `io.github.teo2301.gymcompanion` | gradle, Kotlin packages, paths | Android treats a new id as a new app: no updates, users must reinstall |
| `/mnt/ssdstorage/share/gym-companion`, `~/projects/services/serverchat` | docs/scripts | real paths |
| `android/**/build/**`, `android/app/src/main/assets/gym/**`, `.features_baseline/**`, `release/**`, `data/**`, `.overnight/**` | — | generated / baseline / not ours to touch |
| `REVIEW_overnight.md` | — | historical snapshot |

**Before renaming the two backup error strings** (`docs/backup.js:108`, `docs/backupcrypt.js:55`):
confirm they are only user-facing messages and that no code compares them to detect a backup. If any
comparison exists, keep the literal and change only the message.

## Acceptance

```bash
python3 tools/rename_brand.py --check                 # exit 0
grep -rn "Gym Companion" docs tools/site android/app/src/main android/wear/src README.md AGENTS.md \
  | grep -v assets/gym                                # only allowed exceptions (none expected)
git diff -U0 | grep -E "DB_NAME|github\.io|github\.com/teo2301|gym-companion-|com\.riccioserver|io\.github\.teo2301"
                                                      # MUST be empty
for f in $(git diff --name-only | grep '\.js$'); do node --check "$f" || echo "FAIL $f"; done
node tools/test_nav.js                                # same result as on main (record pass/fail + count)
python3 -m pytest server/test_social.py -q            # if it runs without the live stack; else note skipped
```

Record the before/after result of `node tools/test_nav.js` so the reviewer can tell pre-existing
failures from new ones.

## Do not
- Do not touch the live app (`~/projects/services/serverchat/static/gym/`), do not restart services.
- Do not build/install APKs, do not push, do not open a PR, do not rename the GitHub repo.
- Do not create `Sollevo` domains, DNS or accounts.

## Status
- [x] `tools/rename_brand.py` written
- [x] applied + committed on `rename/sollevo` (`54ee699` script, `2b46ac5` application)
- [x] acceptance run, results below
- [ ] after overnight merge to main: re-run `--check` / `--apply` on main, commit

### Acceptance results (2026-12-13, branch `rename/sollevo`)
```
python3 tools/rename_brand.py --check          exit 0, "clean"
grep -rn "Gym Companion" docs tools/site android/app/src/main android/wear/src README.md
                                               no output (assets/gym excluded; AGENTS.md absent in this worktree)
git diff -U0 | grep -E "...protected strings..."   empty
node --check (all changed .js)                 no failures
node tools/test_nav.js                         before: exit 0, NAV TESTS OK
                                               after:  exit 0, NAV TESTS OK, 223 PASS / 0 FAIL
pytest server/test_social.py -q                not run: pytest is not installed (No module named pytest)
python3 server/test_social.py                  before: 139 PASS / 0 FAIL, SOCIAL TESTS OK
                                               after:  139 PASS / 0 FAIL, SOCIAL TESTS OK
```
Browser/e2e (`tools/e2e.py`) not run here: the Python `playwright` package is not installed in this
worktree (the browser binaries in `~/.cache/ms-playwright` alone are not enough). It serves `docs/`,
which is already renamed, so only the package is missing.
`python3 server/test_social.py` starts its own temp server and passes without the live stack.

## Gotchas learned
- `docs/` and `android/app/src/main/assets/gym/` are generated by `tools/build.sh` from the live app
  (`$GYM_SRC`). This branch renamed `docs/` only; the next build from the untouched source will put
  "Gym Companion" back and the Android in-app UI will still say it. Rename the source app before rebuilding.
- The APK label is now "Sollevo" but the bundled web assets are not, so a freshly built APK shows
  "Sollevo" on the launcher and "Gym Companion" inside until the source is renamed and re-bundled.
- `Pictures/Gym Companion` in `MainActivity.kt` was renamed to `Pictures/Sollevo`; share cards already
  saved by users stay in the old gallery folder (nothing breaks, just two folders).
- Both backup error strings were checked: they are only displayed/thrown, never compared (grep for
  `.message ===` / the literal found no matcher), so `'Not a valid Sollevo backup'` and
  `'Not a Sollevo backup'` are safe.
- `HANDOFF_rename.md` is excluded from the script (it describes the rename); it is gitignored, hence
  committed with `git add -f`. `AGENTS.md`, `PLAN_features.md` and `HANDOFF*.md` are gitignored and not
  present in a fresh worktree; the script still handles them when running on `main`.
- `tools/build.sh` keeps its developer comment and release asset names; the script does not scan it.
