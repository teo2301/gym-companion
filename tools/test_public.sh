#!/usr/bin/env bash
# Tests anyone can run from a fresh clone (this is what CI runs).
#
#   tools/test_public.sh
#
# The app's working source lives outside this repo; docs/ is its published build. This script rebuilds a
# source-shaped folder from docs/ (plus lang/*.json unpacked from lang.js) and runs every tools/test_*.js
# against it, then the Friends server tests. Checks that need owner-only material (a private copy of
# real workout data, the Python twin of the coach) print SKIP instead of failing. tools/test_all.sh is
# the full owner-side run.
set -uo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC=$(mktemp -d)
trap 'rm -rf "$SRC"' EXIT

cp -r "$ROOT/docs/." "$SRC/"
mkdir -p "$SRC/lang"
node -e '
  const fs = require("fs"), path = require("path"), [src] = process.argv.slice(1);
  const packs = {};
  global.I18n = { add: (lang, strings) => { packs[lang] = Object.assign(packs[lang] || {}, strings); } };
  global.window = global;
  require(path.join(src, "lang.js"));
  for (const [lang, strings] of Object.entries(packs))
    fs.writeFileSync(path.join(src, "lang", lang + ".json"), JSON.stringify(strings, null, 2) + "\n");
' "$SRC" || { echo "could not unpack lang.js" >&2; exit 1; }

export GYM_SRC="$SRC" GYM_PUBLIC_TESTS=1
pass=0; fail=0; failed=()
for t in "$ROOT"/tools/test_*.js; do
  if out=$(cd "$ROOT" && timeout 180 node "$t" 2>&1); then
    pass=$((pass + 1))
  else
    fail=$((fail + 1)); failed+=("$(basename "$t")")
    echo "--- FAILED: $(basename "$t")"; echo "$out" | grep -E 'FAIL|Error' | head -5
  fi
done
echo "JS tests: $pass passed, $fail failed"

if (cd "$ROOT/server" && timeout 300 python3 test_social.py >/tmp/gym-test-social.log 2>&1); then
  echo "Server tests: OK"
else
  fail=$((fail + 1)); failed+=("server/test_social.py"); tail -20 /tmp/gym-test-social.log
fi

if [ "$fail" -gt 0 ]; then echo "FAILED: ${failed[*]}"; exit 1; fi
echo "PUBLIC TESTS OK"
