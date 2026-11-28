---
ticket: T08
title: JSON/MD export formats with raw text storage
session: sessions/T08-format-json-md-session.html
---

# T08 — Export any conversation format from one pass

You used to get only HTML when exporting a conversation. Now you can ask for JSON, Markdown, HTML, or any combination with `--format`, and every format pulls from a single `loadConversation` pass so nothing is re-parsed.

## What you'll have

A `exports/` directory containing one file per requested format — for example `session-20261128.json` and `session-20261128.html` — plus a `.export-session.json` status file whose `files[]` array lists every path written. The JSON file carries `schemaVersion`, `source`, `meta`, `stats`, and `messages[]` where each item holds raw `text` (for text/reasoning) or `command`/`input`/`output`/`diff` (for tools) alongside the rendered `html`.

## Before you start

- You're on branch `T08-format-json-md` (or `master`).
- The plugin is installed (`bun install` has run).
- You can run `bun test` and `bun run typecheck`.

## The idea

One `loadConversation` pass normalizes the session into `ItemRender[]` items. Each item now carries both rendered `html` and raw `text` (or `rawInput`/`rawOutput`/`rawDiff` for tools). The export loop iterates over `--format` values and calls the matching writer — HTML via `renderDocument`, JSON via `writeJson` — writing each to disk and collecting paths into `files[]`.

## Step 1: Parse `--format` into a comma-separated list

Without `--format`, the export defaults to HTML only. Passing `--format json,html` writes both. Invalid values like `xml` are rejected.

```bash
bun --eval 'import { parseExportArgs } from "./plugins/export-html.ts"; console.log(parseExportArgs("--format json,html"))'
```

```text
{ format: "json,html" }
```

`parseExportArgs` now recognizes `--format`, splits on commas, trims whitespace, validates against `["json", "md", "html"]`, and re-joins with commas. Passing `--format xml` throws `Invalid format: xml. Valid formats: json, md, html`.

## Step 2: Add `format` to `ExportOptions` and tool schema

The `ExportOptions` type gains `format?: string`. The tool's input schema adds a `format` property so both the slash command and programmatic API can request multiple formats.

## Step 3: Carry raw text through `loadConversation`

Text items get `rawText`, reasoning items get `rawText`, and tool items get `rawInput`, `rawOutput`, `rawDiff`. Redaction is applied to these raw fields too, so secrets never leak into JSON even when redaction is ON.

```bash
bun test plugin-tests/export-format.test.ts -t "rawText"
```

```text
✓ loadConversation includes rawText on items > text items have rawText field [0.49ms]
✓ loadConversation includes rawText on items > reasoning items have rawText field when included [0.15ms]
✓ loadConversation includes rawText on items > tool items have rawInput and rawOutput fields [0.12ms]
✓ loadConversation includes rawText on items > tool items have rawDiff when diff data exists [0.05ms]
```

## Step 4: Write JSON from the normalized conversation

`writeJson` produces canonical JSON with `schemaVersion: 1`, `source`, `meta`, `stats`, and `messages[]`. Each item includes `id`, `kind`, raw `text`, `html`, and for tools: `tool`, `command`, `input`, `output`, `diff`, `filePath`, `additions`, `deletions`. Reasoning items are excluded when `includeReasoning` is false.

```bash
bun test plugin-tests/export-format.test.ts -t "JSON export schema"
```

```text
✓ writeJson produces valid schema with required fields [4.01ms]
✓ writeJson respects includeReasoning=false [0.91ms]
✓ writeJson includes raw text fields for tools [0.92ms]
```

## Step 5: Export multiple formats from one `loadConversation` pass

`exportCurrentSessionV2` now loops over formats, calls the matching writer for each, and returns `{ files: string[], conversation }` instead of a single `{ file, htmlSize }`. The status file's `files[]` array lists all written paths (backward-compatible `file` field retained).

```bash
bun test plugin-tests/export-format.test.ts -t "multi-format export"
```

```text
✓ writes multiple format files from single loadConversation pass [71.14ms]
✓ writes only html when format is html (default) [1.07ms]
✓ writes only json when format is json [0.77ms]
```

## How it fits

```
session data → loadConversation (one pass) → ItemRender[] (with rawText)
                                           │
                                           ├─ renderDocument → .html
                                           └─ writeJson      → .json
                                           └─ (T09: writeMd   → .md)
                                           │
                                           → files[] → .export-session.json
```

## Pitfalls

- **Forgetting `--format` defaults to HTML only.** If you expected JSON and got HTML, check that `--format json` was passed.
- **Raw fields carry redacted text.** When redaction is ON (the default), `rawOutput` and friends contain `[REDACTED: ...]` placeholders, not secrets. This is intentional for JSON/MD archival.

## What you learned

A single normalization pass can feed multiple writers without re-parsing. Raw text fields let JSON/MD archives preserve the original markdown while HTML gets the rendered version.

## Next

Proceed to T09 — MD writer: human-readable Markdown archive with turn headers, fenced code, README, and TUI toast.
