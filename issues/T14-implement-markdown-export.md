---
id: T14
title: Implement Markdown export format
epic: html-redesign
status: review
depends: []
branch: feat/T14-implement-markdown-export
---

# T14 — Implement Markdown export format

**Goal:** Make `--format md` write a `.md` archive: turn headers, reasoning blockquotes, fenced tool outputs, diffs, file list, toast README. The flag is already parsed; only the writer and wire-up are missing.

**Scope:** in: add `renderMarkdown` writer, call it from export path when `opts.format` includes `md`, write file alongside HTML/JSON, preserve `includeReasoning` / `includeFiles` / `redact` semantics, generate multi-file toast notice | out: HTML renderer (T11), JSON writer (T13)

**Output (runnable):**
`/export-session --format md --title "Test"` → creates `exports/Test-<timestamp>.md` with:
```markdown
# Test

**Model:** claude-3.5-sonnet  **Directory:** /path/to/project
**Created:** 2026-12-04T10:00:00Z  **Updated:** 2026-12-04T10:05:00Z
**Tokens:** 1,234 in · 567 out  **Cost:** $0.0012

---

## 1 · user · 10:00:00

Hello world

## 2 · assistant · 10:00:05

> **Reasoning**
> I need to greet the user.

Hi there!

### Tool: edit (ok, 123ms)
```diff
--- a/file.ts
+++ b/file.ts
@@ -1,3 +1,4 @@
+import foo from 'bar'
```

---

## Files changed
- `file.ts` (+1 −0)

---

> Exported by opencode-export-session — open `Test-<timestamp>.html` for interactive view
```

**Acceptance:**
- [x] `--format md` produces valid Markdown file at expected path
- [x] Turn headers: `## <n> · role · time`
- [x] Reasoning as `> **Reasoning**` blockquotes; `--no-include-reasoning` omits
- [x] Tool calls: `### Tool: <name> (<status>, <duration>ms)` + fenced output (`diff` for edits, `json` for other tools)
- [x] File list section with additions/deletions
- [x] Toast notice at bottom linking to HTML export
- [x] `opts.redact` applied to tool inputs/outputs/diffs when not `"none"`
- [x] Multiple formats: `--format html,md,json` writes all three files
- [x] Typecheck clean, no new dependencies

**Tests:** new tests in `plugin-tests/export-format.test.ts` (or new file `export-md.test.ts`)

**Refs:** v2.5.1 (`ddde60b`) Markdown writer from T09, README format table

**Run log:**
- `bun run typecheck` → `$ tsc --noEmit`, no diagnostics.
- `bun test plugin-tests/export-md.test.ts` → 8 pass, 0 fail (40 expect calls).
- `bun test` → 148 pass, 0 fail across 11 files.
- Demo `--format md` on a two-turn edit fixture → `exports/Test-20261205-074707.md`, 642 bytes.
- Visible result: `# Test`, `**Model:** anthropic/claude-sonnet-4-6`, `## 1 · user · 22:13:20`, `> **Reasoning**`, `### Tool: edit (ok, 123ms)`, ```` ```diff ````, `## Files changed` → `` `file.ts` (+1 −0) ``, toast links `Test-20261205-074707.html`.
- `opts.redact` covered by test: `sk-…` becomes `[REDACTED: api key]` in input/output/diff.
- Multi-format covered by test: `--format html,md,json` writes three files with the same timestamp base.
- Session export: `docs/sessions/T14-implement-markdown-export-session.html` (1264.7 KiB).
- Tutorial: `docs/tutorials/T14-implement-markdown-export.md` → `VERDICT PASS` (6 commands, 45 output lines).