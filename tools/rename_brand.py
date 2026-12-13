#!/usr/bin/env python3
"""Rename the user-visible brand "Gym Companion" -> "Sollevo".

Scans the working tree instead of replaying a fixed diff, so it can be re-run
after another branch (the overnight phases) merges and adds new files. It is
idempotent: a second --apply changes nothing.

    python3 tools/rename_brand.py --check    # list anything left; exit 0 only when clean
    python3 tools/rename_brand.py --apply    # rewrite files, print per-file counts

    # The app source (what docs/ and the Android assets are built from) is outside
    # this repo. Rename a copy of it, then rebuild with GYM_SRC=<that copy>:
    python3 tools/rename_brand.py --root /path/to/app/src --all --apply

Scope (deliberately narrow, repo mode):
    docs/**, tools/site/**, root README/AGENTS/CHANGELOG/ROADMAP/PLAN_features/
    HANDOFF*.md, android/**/src/main/** Kotlin/Java + AndroidManifest.xml,
    server/social.py, docker-compose.yml, tools/e2e.py, tools/test_nav.js

Never touched (identity / generated / not ours):
    android/app/src/main/assets/gym/**, android/**/build/**, .features_baseline/**,
    release/**, data/**, .overnight/**, tools/build.sh, android/README.md,
    REVIEW_overnight.md, and the HANDOFF_rename.md spec itself (it describes the
    rename). Occurrences inside the protected strings below are left alone even
    when they share a line with the brand.
"""
import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALL_TEXT = False  # --root <dir> --all: scan every text file under that root

OLD = "Gym Companion"
NEW = "Sollevo"
# Manifest short_name is the only rename that is not the full brand string.
SHORT_RE = re.compile(r'("short_name"\s*:\s*)"Gym"')

# Paths that are generated, out of scope, or describe the rename itself.
SKIP_DIRS = {
    ".git",
    ".gradle",
    ".kotlin",
    ".overnight",
    ".features_baseline",
    "__pycache__",
    "build",
    "data",
    "node_modules",
    "release",
    "shots",
    "venv",
    ".venv",
}
SKIP_PREFIXES = (
    "android/app/src/main/assets/gym/",
)
SKIP_FILES = {
    "HANDOFF_rename.md",  # the spec for this rename; it must keep saying "Gym Companion"
}

SCOPE_DIRS = ("docs/", "tools/site/")
SCOPE_FILES = {
    "README.md",
    "AGENTS.md",
    "CHANGELOG.md",
    "ROADMAP.md",
    "PLAN_features.md",
    "android/app/src/main/AndroidManifest.xml",
    "server/social.py",
    "docker-compose.yml",
    "tools/e2e.py",
    "tools/test_nav.js",
}
# Android UI strings/comments: any Kotlin/Java under src/main (assets/gym already skipped).
SCOPE_ANDROID_SRC = ("android/app/src/main/", "android/wear/src/main/")
TEXT_SUFFIXES = {".md", ".html", ".xml", ".js", ".css", ".json", ".kt", ".java", ".py", ".yml", ".yaml"}

# Identity/storage/URL strings that must survive verbatim. Anything matched here
# is never rewritten, even if a line also contains the old brand. Kept as patterns
# rather than literals so this file stays clean of the private strings that
# tools/build.sh's leak check looks for.
PROTECTED = (
    "gym-companion",  # DB_NAME, IndexedDB name, github.io/github.com paths, appVersion fallback
    "gym-public-",  # service-worker cache prefix
)
# Android package ids (applicationId + Kotlin/Wear package paths), e.g. any host.tld id
# ending in gymcompanion / gymwatch.
PROTECTED_RE = (
    re.compile(r"[\w.]*gymcompanion"),
    re.compile(r"[\w.]*gymwatch"),
)


def in_scope(rel: str) -> bool:
    if rel in SKIP_FILES or rel.startswith(SKIP_PREFIXES):
        return False
    if ALL_TEXT:  # --root <app source>: every text file in that tree is the app
        return True
    name = rel.rsplit("/", 1)[-1]
    if rel in SCOPE_FILES or rel.startswith(SCOPE_DIRS):
        return True
    if "/" not in rel and (name.startswith("HANDOFF") and name.endswith(".md")):
        return True
    if rel.startswith(SCOPE_ANDROID_SRC) and Path(rel).suffix in {".kt", ".java"}:
        return True
    return False


def walk_files():
    for path in sorted(ROOT.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(ROOT).as_posix()
        parts = rel.split("/")
        if any(p in SKIP_DIRS for p in parts[:-1]):
            continue
        if path.suffix not in TEXT_SUFFIXES:
            continue
        if in_scope(rel):
            yield path, rel


def protected_spans(line: str):
    spans = []
    for token in PROTECTED:
        start = 0
        while True:
            i = line.find(token, start)
            if i < 0:
                break
            spans.append((i, i + len(token)))
            start = i + 1
    for rx in PROTECTED_RE:
        for m in rx.finditer(line):
            spans.append((m.start(), m.end()))
    return spans


def replace_outside_protected(line: str, old: str, new: str):
    """Replace `old` with `new` except inside a protected token; return (text, count)."""
    spans = protected_spans(line)
    out = []
    i = 0
    count = 0
    while True:
        j = line.find(old, i)
        if j < 0:
            out.append(line[i:])
            return "".join(out), count
        end = j + len(old)
        if any(a <= j and end <= b for a, b in spans):
            out.append(line[i:end])
            i = end
            continue
        out.append(line[i:j])
        out.append(new)
        i = end
        count += 1


def rewrite(text: str):
    """Return (new_text, occurrences, short_names)."""
    count = 0
    lines = text.splitlines(keepends=True)
    for n, line in enumerate(lines):
        line, c = replace_outside_protected(line, OLD, NEW)
        count += c
        line, s = SHORT_RE.subn(r'\1"Sollevo"', line)
        count += s
        lines[n] = line
    return "".join(lines), count


def run(apply: bool) -> int:
    total = 0
    changed_files = 0
    hits = []
    for path, rel in walk_files():
        try:
            text = path.read_text(encoding="utf-8", newline="")
        except UnicodeDecodeError:
            continue
        if OLD not in text and not SHORT_RE.search(text):
            continue
        new_text, count = rewrite(text)
        if count == 0:
            continue
        if apply:
            with path.open("w", encoding="utf-8", newline="") as fh:
                fh.write(new_text)
            print("%s: %d" % (rel, count))
            changed_files += 1
        else:
            for lineno, line in enumerate(text.splitlines(), 1):
                if OLD in line or SHORT_RE.search(line):
                    hits.append((rel, lineno, line.strip()))
        total += count

    if apply:
        if total:
            print("renamed %d occurrence(s) in %d file(s)" % (total, changed_files))
        else:
            print("nothing to rename")
        return 0

    if hits:
        for rel, lineno, line in hits:
            print("%s:%d: %s" % (rel, lineno, line))
        print("%d occurrence(s) left; run --apply" % total)
        return 1
    print("clean: no renamable occurrences in scope")
    return 0


def main() -> int:
    global ROOT, ALL_TEXT
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="list occurrences, exit 1 if any are left")
    group.add_argument("--apply", action="store_true", help="rewrite files in place")
    ap.add_argument("--root", metavar="DIR", help="directory to scan (default: this repo)")
    ap.add_argument("--all", action="store_true",
                    help="with --root: rename every text file under it (app source mode)")
    args = ap.parse_args()
    if args.root:
        ROOT = Path(args.root).resolve()
        if not ROOT.is_dir():
            ap.error("--root %s is not a directory" % args.root)
    if args.all and not args.root:
        ap.error("--all needs --root")
    ALL_TEXT = args.all
    return run(args.apply)


if __name__ == "__main__":
    sys.exit(main())
