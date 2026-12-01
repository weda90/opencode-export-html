#!/usr/bin/env bash
# Single-command pipeline for the lesson-from-session skill.
#
#   bash tutorial.sh <session-export> <out.md> [title]
#   bash tutorial.sh --from T95 --to T120 <session> <out.md> [title]
#   bash tutorial.sh --parts 5 <session> <out.md> [title]
#
# With --parts N, the session is split into N turn ranges, each rendered to
# <out>-NN.md and verified; <out.md> is written as an index pointing at them.
# Resolves its own directory so it works from any cwd. Exits non-zero on any
# failure; prints VERDICT PASS / FAIL at the end.
#
set -eo pipefail

SKILL_DIR="$(cd "$(dirname "$0")" && pwd)"

FROM=""
TO=""
PARTS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --from) FROM="$2"; shift 2 ;;
    --to)   TO="$2";   shift 2 ;;
    --parts) PARTS="$2"; shift 2 ;;
    --) shift; break ;;
    *) break ;;
  esac
done

SESSION="${1:?usage: tutorial.sh <session-export> <out.md> [title] [--from T95] [--to T120] [--parts N]}"
OUT="${2:?usage: tutorial.sh <session-export> <out.md> [title] [--from T95] [--to T120] [--parts N]}"
TITLE="${3:-}"

MODEL="$(mktemp)"
PARTMODEL="$(mktemp)"
RANGES_FILE="$(mktemp)"
trap 'rm -f "$MODEL" "$PARTMODEL" "$RANGES_FILE"' EXIT

DIGEST_EXTRA=()
[ -n "$FROM" ] && DIGEST_EXTRA+=(--from "$FROM")
[ -n "$TO" ]   && DIGEST_EXTRA+=(--to "$TO")

echo "== digest   $SESSION -> $MODEL"
node "$SKILL_DIR/digest.mjs" "$SESSION" --manual --json "$MODEL" "${DIGEST_EXTRA[@]}"

run_part() {
  local partModel="$1" partOut="$2" pFrom="$3" pTo="$4" pLabel="$5"
  local partExtra=()
  [ -n "$pFrom" ] && partExtra+=(--from "$pFrom")
  [ -n "$pTo" ]   && partExtra+=(--to "$pTo")
  echo "== digest   $SESSION -> $partModel ($pLabel)"
  node "$SKILL_DIR/digest.mjs" "$SESSION" --manual --json "$partModel" "${partExtra[@]}"
  echo "== render   $partModel -> $partOut"
  node "$SKILL_DIR/render.mjs" "$partModel" "$partOut" "$TITLE"
  echo "== verify   $partOut against $SESSION ($pLabel)"
  local verdict
  verdict="$(node "$SKILL_DIR/verify.mjs" "$partOut" "$SESSION" "${partExtra[@]}" 2>&1 || true)"
  echo "$verdict"
  if ! echo "$verdict" | grep -q 'VERDICT PASS'; then
    echo "== FAIL: fix $partOut, then rerun this command"
    exit 1
  fi
  echo "== OK: $partOut"
}

if [ -n "$PARTS" ]; then
  # total turns and per-part turn ranges (1-based, inclusive), one "start end" per line
  node -e '
    const fs = require("fs");
    const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const T = m.turns.length;
    const P = parseInt(process.argv[2], 10) || 1;
    for (let i = 1; i <= P; i++) {
      const s = 1 + Math.floor((i - 1) * T / P);
      const e = Math.floor(i * T / P);
      console.log(s + " " + e);
    }
  ' "$MODEL" "$PARTS" > "$RANGES_FILE"

  # derive index/part file names from OUT
  OUT_BASE="${OUT%.md}"
  OUT_DIR="$(dirname "$OUT")"
  [ "$OUT_DIR" = "." ] && OUT_DIR=""
  PART_BASE="$(basename "$OUT_BASE")"
  TITLE_RAW="${TITLE:-${OUT_BASE##*/}}"
  TITLE_YAML="$(node -e 'process.stdout.write(JSON.stringify(process.argv[1]))' "$TITLE_RAW")"
  {
    echo "---"
    echo "title: $TITLE_YAML"
    echo "session: $SESSION"
    echo "parts: $PARTS"
    echo "---"
    echo ""
    echo "# ${TITLE:-${OUT_BASE##*/}}"
    echo ""
    echo "This tutorial is split into $PARTS parts (by session turn range) because the"
    echo "full replay exceeded a single readable file. Read the parts in order."
    echo ""
    echo "## Parts"
    echo ""
    i=1
    while read -r s e; do
      [ -z "$s" ] && continue
      partFile="${PART_BASE}-$(printf '%02d' "$i").md"
      [ -n "$OUT_DIR" ] && partFile="$OUT_DIR/$partFile"
      echo "- [Part $i: turns $s-$e]($partFile)"
      i=$((i + 1))
    done < "$RANGES_FILE"
    echo ""
    echo "Run each part individually:  bash tutorial.sh --from T<start> --to T<end> $SESSION <part-file> \"$TITLE\""
  } > "$OUT"

  i=1
  while read -r s e; do
    [ -z "$s" ] && continue
    partOut="${PART_BASE}-$(printf '%02d' "$i").md"
    [ -n "$OUT_DIR" ] && partOut="$OUT_DIR/$partOut"
    run_part "$PARTMODEL" "$partOut" "$s" "$e" "part $i"
    i=$((i + 1))
  done < "$RANGES_FILE"

  echo "== OK: $OUT (index over $PARTS parts)"
  exit 0
fi

echo "== render   $MODEL -> $OUT"
node "$SKILL_DIR/render.mjs" "$MODEL" "$OUT" "$TITLE"

echo "== verify   $OUT against $SESSION"
VERDICT="$(node "$SKILL_DIR/verify.mjs" "$OUT" "$SESSION" "${DIGEST_EXTRA[@]}" 2>&1 || true)"
echo "$VERDICT"

if echo "$VERDICT" | grep -q 'VERDICT PASS'; then
  echo "== OK: $OUT"
  exit 0
else
  echo "== FAIL: fix $OUT, then rerun this command"
  exit 1
fi
