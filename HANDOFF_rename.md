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
- [x] app source renamed in a copy + `tools/build.sh` re-run: `docs/` and the Android assets
      regenerated from source, cache hash bumped
- [ ] after the overnight merge to main: rename the merged source, rebuild, commit

### Deploy pipeline (read before merging)

`docs/` and `android/app/src/main/assets/gym/` are **generated** by `tools/build.sh` from `$GYM_SRC`
(default `~/projects/services/serverchat/static/gym`, which the private server also serves). The rename
has to live in the **source**, or the next build reverts it.

1. merge the overnight branch into `main` as planned.
2. `python3 tools/rename_brand.py --root <app source> --all --check` -> review the list.
3. `--apply`, then `GYM_SRC=<app source> tools/build.sh` -> regenerates `docs/` + Android assets.
4. commit; the server needs no restart for static files (the app picks the new shell up on next load or
   on the next service-worker cache swap).

Verified on this branch: rebuilding from an **unrenamed** source reproduces `main` byte-for-byte, so a
build diff after the rename contains only the rename.

### Acceptance results (2026-12-13, branch `rename/sollevo`, after review fixes)
```
rename_brand.py --check (repo)                  exit 0, "clean"
rename_brand.py --apply (second run)            "nothing to rename" (idempotent)
--root <copy of app source> --all --apply       51 occurrences / 38 files; re-check clean
protected strings, source copy before/after     gym-companion' 2/2, gym-companion-1 1/1,
                                                github.io/gym-companion 3/3
tools/build.sh with renamed source              leak check passes; cache 728ba876798e -> c7dca828efae
grep -rIl "Gym Companion" docs assets tools/site 0 files
node --check (all changed .js)                  0 failures
node tools/test_nav.js                          NAV TESTS OK, 223 PASS / 0 FAIL (same as main)
python3 server/test_social.py                   SOCIAL TESTS OK, 139 PASS / 0 FAIL (same as main)
tools/e2e.py                                    NOT RUN: Python playwright package missing;
                                                header assertion updated, run where it is installed
```
`python3 server/test_social.py` starts its own temp server and passes without the live stack. `pytest` is
not installed here, so the canonical runner was used.

## Gotchas learned
- `tools/build.sh` runs its leak check over `$ROOT/tools` too: a rename script must not contain private
  literals (hostnames, paths). Package ids are matched with regexes (`*gymcompanion`, `*gymwatch`).
- `docs/` looks like the app source but is build output; renaming it alone is reverted by the next build.
  The source rename + rebuild is now done on this branch, so `docs/`, Android assets and label agree.
- Both backup error strings were checked: they are only displayed/thrown, never compared (`say()` /
  `err.message`), so `'Not a valid Sollevo backup'` / `'Not a Sollevo backup'` are safe.
- `Pictures/Gym Companion` in `MainActivity.kt` is now `Pictures/Sollevo`; previously saved share cards
  stay in the old gallery folder (nothing breaks, just two folders).
- `HANDOFF_rename.md` is gitignored and skipped by the script (it describes the rename), so it needs
  `git add -f`. Other gitignored docs (`AGENTS.md`, `PLAN_features.md`, `HANDOFF*.md`) are handled when
  the script runs on a real checkout.
