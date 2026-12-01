#!/usr/bin/env bash
# Single-command pipeline for the tutorial-from-session skill.
#
#   bash tutorial.sh <session-export.json> <out.md> [title]
#
# Resolves its own directory so it works from any cwd. Exits non-zero on
# any failure; prints VERDICT PASS / FAIL at the end.
#
set -euo pipefail

SKILL_DIR="$(cd "$(dirname "$0")" && pwd)"

SESSION="${1:?usage: tutorial.sh <session-export.json> <out.md> [title]}"
OUT="${2:?usage: tutorial.sh <session-export.json> <out.md> [title]}"
TITLE="${3:-}"

MODEL="$(mktemp)"
trap 'rm -f "$MODEL"' EXIT

echo "== digest   $SESSION -> $MODEL"
node "$SKILL_DIR/digest.mjs" "$SESSION" --manual --json "$MODEL"

echo "== render   $MODEL -> $OUT"
if [ -n "$TITLE" ]; then
  node "$SKILL_DIR/render.mjs" "$MODEL" "$OUT" "$TITLE"
else
  node "$SKILL_DIR/render.mjs" "$MODEL" "$OUT"
fi

echo "== verify   $OUT against $SESSION"
VERDICT="$(node "$SKILL_DIR/verify.mjs" "$OUT" "$SESSION" 2>&1 || true)"
echo "$VERDICT"

if echo "$VERDICT" | grep -q 'VERDICT PASS'; then
  echo "== OK: $OUT"
  exit 0
else
  echo "== FAIL: fix $OUT, then rerun this command"
  exit 1
fi
