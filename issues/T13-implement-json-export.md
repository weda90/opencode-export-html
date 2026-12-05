---
id: T13
title: Implement JSON export format
epic: html-redesign
status: doing
depends: []
branch: feat/T13-implement-json-export
---

# T13 — Implement JSON export format

**Goal:** Make `--format json` write a `.json` file with canonical schema (meta, messages[], stats, raw tool I/O, files[]). The flag is already parsed; only the writer and wire-up are missing.

**Scope:** in: add `renderJson` writer, call it from export path when `opts.format` includes `json`, write file alongside HTML (or instead if html not in formats), preserve `includeReasoning` / `includeFiles` / `redact` semantics | out: HTML renderer (T11), Markdown writer (T14)

**Output (runnable):**
`/export-session --format json --title "Test"` → creates `exports/Test-<timestamp>.json` with:
```json
{
  "meta": { "title": "...", "model": "...", "directory": "...", "created": "...", "updated": "...", "tokens": {...}, "cost": ... },
  "messages": [
    { "index": 0, "role": "user", "timestamp": "...", "items": [ { "kind": "text", "text": "...", "html": "..." } ] },
    { "index": 1, "role": "assistant", "timestamp": "...", "items": [
        { "kind": "text", "text": "...", "html": "..." },
        { "kind": "reasoning", "text": "...", "html": "..." },
        { "kind": "tool", "name": "edit", "status": "ok", "duration": 123, "input": {...}, "output": "...", "diff": "...", "attachments": [...] }
      ] }
  ],
  "stats": { "turns": 2, "tools": 1, "files": 1 },
  "files": [ { "path": "...", "additions": 10, "deletions": 2 } ]
}
```

**Acceptance:**
- [x] `--format json` produces valid JSON file at expected path
- [x] Schema includes all fields above (meta, messages[], stats, files[])
- [x] `items[kind="reasoning"]` present by default; `--no-include-reasoning` omits them
- [x] `items[kind="tool"]` includes `input`, `output`, `diff`, `attachments`, `status`, `duration`
- [x] `files[]` aggregates unique paths from edit/write tools with additions/deletions
- [x] `opts.redact` applied to tool inputs/outputs/diffs when not `"none"`
- [x] Multiple formats: `--format html,json` writes both files
- [x] Typecheck clean, no new dependencies
- [x] Back-compat: legacy `export-html` format alias still maps to html

**Tests:** new tests in `plugin-tests/export-format.test.ts` (or new file `export-json.test.ts`)

**Refs:** v2.5.1 (`ddde60b`) JSON writer from T08, README format table

**Run log:**
- `bun run typecheck` → clean after format-aware output resolver (initial TS2739 reproduced).
- `bun test plugin-tests/export-json.test.ts` → 12 pass, 0 fail.
- `bun test` → 140 pass, 0 fail across 10 files.
- Demo `--format json` → `exports/Test-20261205-073051.json`, 1543 bytes; `meta/messages/stats/files` shown.
- `--format html,json`, bare `--output base`, explicit `.html`, multi-file `files[]`, `includeFiles=false`, `redact:"none"` covered.
- Tutorial `docs/tutorials/T13-implement-json-export.md` → `VERDICT PASS` (4 commands, 86 output lines).
- Session `docs/sessions/T13-implement-json-export-session.html` exported (1561.4 KiB).