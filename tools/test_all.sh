#!/usr/bin/env bash
# One command for every check, so a review never skips a test (see PLAN_features.md, "One test command").
#
#   tools/test_all.sh                     # full run: syntax, unit tests, wrap baseline, build, e2e
#   GYM_SRC=/path/to/static/gym tools/test_all.sh
#
# Steps, in order (stops at the first failure, exit 1):
#   1. node --check on every app + tools JS file, py_compile on Python that ships here
#   2. every tools/test_*.js   (each prints "<NAME> TESTS OK"); GYM_SRC is passed through
#   3. every tools/test_*.py   (the JS/Python parity scripts; skipped when there are none)
#   4. test_wrap.js output must be byte-identical to .features_baseline/test_wrap.out
#   5. tools/build.sh          (also the leak check)
#   6. tools/e2e.py            (WebKit + Chromium) must print "E2E OK"
#
# App source comes from $GYM_SRC (default: the live copy, same as the other tools). Python is $PYTHON
# when set, else the first interpreter that can import playwright (the .overnight venv has it).
set -uo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
export GYM_SRC=${GYM_SRC:-$HOME/projects/services/serverchat/static/gym}
NODE=${NODE:-node}
PY=${PYTHON:-}
if [ -z "$PY" ]; then
  for cand in "$ROOT/.overnight/venv/bin/python" python3; do
    if "$cand" -c 'import playwright' >/dev/null 2>&1; then PY=$cand; break; fi
  done
fi
PY=${PY:-python3}

step() { printf '\n== %s\n' "$*"; }
die() { printf '\nFAILED: %s\n' "$*" >&2; exit 1; }

printf 'gym source: %s\npython:     %s\n' "$GYM_SRC" "$PY"
[ -f "$GYM_SRC/gymcore.js" ] || die "no app at $GYM_SRC (set GYM_SRC)"

step "syntax"
for f in "$GYM_SRC"/*.js "$ROOT"/tools/*.js; do
  "$NODE" --check "$f" || die "node --check $f"
done
for f in "$ROOT"/tools/*.py "$ROOT"/server/*.py; do
  [ -e "$f" ] || continue
  "$PY" -m py_compile "$f" || die "py_compile $f"
done
echo "  js + py syntax ok"

step "unit tests (tools/test_*.js)"
js_count=0
for t in "$ROOT"/tools/test_*.js; do
  [ -e "$t" ] || continue
  js_count=$((js_count + 1))
  outfile=$(mktemp) || exit 1
  if ! "$NODE" "$t" > "$outfile" 2>&1; then
    tail -30 "$outfile"; rm -f "$outfile"; die "$(basename "$t")"
  fi
  printf '  %s: %s\n' "$(basename "$t")" "$(tail -1 "$outfile")"
  rm -f "$outfile"
done
[ "$js_count" -gt 0 ] || die "no tools/test_*.js found"

step "parity tests (tools/test_*.py)"
py_count=0
for t in "$ROOT"/tools/test_*.py; do
  [ -e "$t" ] || continue
  py_count=$((py_count + 1))
  outfile=$(mktemp) || exit 1
  if ! "$PY" "$t" > "$outfile" 2>&1; then
    tail -30 "$outfile"; rm -f "$outfile"; die "$(basename "$t")"
  fi
  printf '  %s: %s\n' "$(basename "$t")" "$(tail -1 "$outfile")"
  rm -f "$outfile"
done
if [ "$py_count" -eq 0 ]; then echo "  (none yet)"; fi

step "wrap output identical to baseline"
BASE_OUT=${GYM_BASELINE:-$ROOT/.features_baseline}/test_wrap.out
if [ -f "$BASE_OUT" ]; then
  outfile=$(mktemp) || exit 1
  "$NODE" "$ROOT/tools/test_wrap.js" > "$outfile" 2>&1 || { tail -30 "$outfile"; rm -f "$outfile"; die "tools/test_wrap.js"; }
  diff -u "$BASE_OUT" "$outfile" || { rm -f "$outfile"; die "test_wrap.js output differs from $BASE_OUT"; }
  rm -f "$outfile"
  echo "  identical to $(basename "$BASE_OUT")"
else
  echo "  skipped: no $BASE_OUT"
fi

step "build (docs/ + android assets + leak check)"
bash "$ROOT/tools/build.sh" 2>&1 | tail -8 | sed 's/^/  /'
[ "${PIPESTATUS[0]}" -eq 0 ] || die "tools/build.sh"

step "e2e (WebKit + Chromium)"
e2e=$(mktemp) || exit 1
"$PY" "$ROOT/tools/e2e.py" > "$e2e" 2>&1
rc=$?
tail -12 "$e2e" | sed 's/^/  /'
if [ "$rc" -ne 0 ] || ! grep -q 'E2E OK' "$e2e"; then
  rm -f "$e2e"; die "tools/e2e.py did not print E2E OK"
fi
rm -f "$e2e"

printf '\nALL TESTS OK (%s js, %s py)\n' "$js_count" "$py_count"
