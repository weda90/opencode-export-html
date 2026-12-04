---
id: T14
title: Implement Markdown export format
epic: html-redesign
status: ready-for-agent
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
- [ ] `--format md` produces valid Markdown file at expected path
- [ ] Turn headers: `## <n> · role · time`
- [ ] Reasoning as `> **Reasoning**` blockquotes; `--no-include-reasoning` omits
- [ ] Tool calls: `### Tool: <name> (<status>, <duration>ms)` + fenced output (`diff` for edits, `json` for other tools)
- [ ] File list section with additions/deletions
- [ ] Toast notice at bottom linking to HTML export
- [ ] `opts.redact` applied to tool inputs/outputs/diffs when not `"none"`
- [ ] Multiple formats: `--format html,md,json` writes all three files
- [ ] Typecheck clean, no new dependencies

**Tests:** new tests in `plugin-tests/export-format.test.ts` (or new file `export-md.test.ts`)

**Refs:** v2.5.1 (`ddde60b`) Markdown writer from T09, README format table

**Run log:** (to fill on completion)