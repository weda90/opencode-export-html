---
id: T08
title: Add JSON/MD export formats with raw text storage
epic: export-formats
status: todo   # todo | doing | review | done
depends: []
branch: feat/T08-format-json-md
---
# T08 — Add JSON/MD export formats with raw text storage

**Goal:** `/export-session --format json,md,html` writes archival JSON (canonical) and human-readable Markdown alongside HTML, all from one `loadConversation` pass.

**Scope:** in: `--format` arg parsing, `ExportOptions.format`, JSON writer, raw `text` field on items, reasoning ON by default for JSON/MD, redaction ON by default for all formats, status `files[]` array, base `--output` with per-format extension | out: HTML renderer changes, digest/query tool (separate skill), tutorial generator (separate skill), MD writer (T09)

**Output (runnable):**
`/export-session --format json,md,html --title "Test session"` → creates 3 files in `exports/`, status shows `files: ["test-session-20261128-143000.json", "test-session-20261128-143000.md", "test-session-20261128-143000.html"]`

**Acceptance:**
- [ ] `--format` accepts comma-separated values: `json`, `md`, `html` (default: `html`)
- [ ] JSON schema: `schemaVersion`, `source`, `stats`, `messages[]` with `items[]` containing `id`, `kind`, raw `text` (markdown), `html`, `tool`, `command`, `input`, `output`, `diff`, `status`, `filePath`, `additions`, `deletions`
- [ ] Reasoning items included by default in JSON/MD (`includeReasoning` defaults true for non-html), `--no-include-reasoning` to opt out
- [ ] Redaction ON by default for all formats, `--no-redact` to opt out
- [ ] Status file `files[]` lists all written paths; TUI toast shows count
- [ ] Unit tests for JSON schema

**Tests:** new test file `plugin-tests/export-format.test.ts` + fixtures

**Refs:** research/T01-template-analysis.md, template.html structure for diff/turn mapping

**Run log:** (agent fills, ≤10 lines: command + actual human-interpretable output sample)

**Notes/Risks:**
- Keep single `loadConversation` pass — add `rawText` field to ItemRender types, pass through to writers
- JSON must be stable schema for external tools; version with `schemaVersion`
- Attachments: JSON stores metadata only; dataUri only when `--include-files`