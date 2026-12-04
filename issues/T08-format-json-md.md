---
id: T08
title: Add JSON/MD export formats with raw text storage
epic: export-formats
status: done   # todo | doing | review | done
depends: []
branch: feat/T08-format-json-md
---
# T08 — Add JSON/MD export formats with raw text storage

**Goal:** `/export-session --format json,md,html` writes archival JSON (canonical) and human-readable Markdown alongside HTML, all from one `loadConversation` pass.

**Scope:** in: `--format` arg parsing, `ExportOptions.format`, JSON writer, raw `text` field on items, reasoning ON by default for JSON/MD, redaction ON by default for all formats, status `files[]` array, base `--output` with per-format extension | out: HTML renderer changes, digest/query tool (separate skill), tutorial generator (separate skill), MD writer (T09)

**Output (runnable):**
`/export-session --format json,md,html --title "Test session"` → creates 3 files in `exports/`, status shows `files: ["test-session-20261128-143000.json", "test-session-20261128-143000.md", "test-session-20261128-143000.html"]`

**Acceptance:**
- [x] `--format` accepts comma-separated values: `json`, `md`, `html` (default: `html`)
- [x] JSON schema: `schemaVersion`, `source`, `stats`, `messages[]` with `items[]` containing `id`, `kind`, raw `text` (markdown), `html`, `tool`, `command`, `input`, `output`, `diff`, `status`, `filePath`, `additions`, `deletions`
- [x] Reasoning items included by default in JSON/MD (`includeReasoning` defaults true for non-html), `--no-include-reasoning` to opt out
- [x] Redaction ON by default for all formats, `--no-redact` to opt out
- [x] Status file `files[]` lists all written paths; TUI toast shows count
- [x] Unit tests for JSON schema

**Tests:** new test file `plugin-tests/export-format.test.ts` + fixtures

**Refs:** research/T01-template-analysis.md, template.html structure for diff/turn mapping

**Run log:** (agent fills, ≤10 lines: command + actual human-interpretable output sample)
```
$ bun test plugin-tests/export-format.test.ts
✓ parseExportArgs --format > default format is html when not specified [0.23ms]
✓ parseExportArgs --format > parses --format with single value [0.05ms]
✓ parseExportArgs --format > parses --format with comma-separated values [0.03ms]
✓ parseExportArgs --format > rejects invalid format [0.06ms]
✓ parseExportArgs --format > allows equals syntax for comma-separated formats [0.05ms]
✓ JSON export schema > writeJson produces valid schema with required fields [4.01ms]
✓ JSON export schema > writeJson respects includeReasoning=false [0.91ms]
✓ JSON export schema > writeJson includes raw text fields for tools [0.92ms]
✓ exportCurrentSessionV2 multi-format export > writes multiple format files from single loadConversation pass [71.14ms]
✓ exportCurrentSessionV2 multi-format export > writes only html when format is html (default) [1.07ms]
✓ exportCurrentSessionV2 multi-format export > writes only json when format is json [0.77ms]
✓ export-session status file includes files[] > status file has files array when multiple formats exported [0.84ms]
✓ loadConversation includes rawText on items > text items have rawText field [0.49ms]
✓ loadConversation includes rawText on items > reasoning items have rawText field when included [0.15ms]
✓ loadConversation includes rawText on items > tool items have rawInput and rawOutput fields [0.12ms]
✓ loadConversation includes rawText on items > tool items have rawDiff when diff data exists [0.05ms]
 16 pass, 0 fail, 69 expect() calls

$ cat demo-output/exports/.export-session.json
{"status":"done","started":1795876350819,"file":".../demo-session-20261128-213230.json","files":[".../demo-session-20261128-213230.json",".../demo-session-20261128-213230.html"],"messages":2,"tools":1}

$ cat demo-output/exports/demo-session-20261128-213230.json
{ "schemaVersion": 1, "source": "opencode-export-session", "messages": [ { "items": [ { "kind": "reasoning", "text": "The user wants a React dashboard..." } ] } ] }
```

**Notes/Risks:**
- Keep single `loadConversation` pass — add `rawText` field to ItemRender types, pass through to writers
- JSON must be stable schema for external tools; version with `schemaVersion`
- Attachments: JSON stores metadata only; dataUri only when `--include-files`