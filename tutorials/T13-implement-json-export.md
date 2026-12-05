---
ticket: T13
title: Implement JSON export format
session: sessions/T13-implement-json-export-session.html
---

# T13 — A conversation you can parse, not only read

An HTML export is perfect for a human and useless for a script. If you want to feed a
transcript to a tutorial generator, diff two runs, or count how many files a session
touched, you need the same conversation as data. This ticket adds that second exit:
`--format json` writes a structured archive next to the HTML one.

## What you'll have

Running the export with `--format json` writes
`exports/<title>-<timestamp>.json`. It has `meta` (title, model, directory,
timestamps, tokens, cost), `messages[]` (index, role, timestamp, items), `stats`
(turns, tools, files), and `files[]` (unique edited paths with additions/deletions).
Tool items keep their raw `input` object, `output`, `diff`, `attachments`, `status`,
and `duration`, so nothing shown in HTML is lost.

## Before you start

- The existing `export_session` plugin and its tests
- `bun` on PATH (the lockfile is `bun.lock`)
- A clean branch from `main`

## The idea

The exporter already builds one normalized `Conversation`. HTML is one renderer over
it; JSON should be another renderer over the same object, not a second session pass.

```
session parts ──normalize──▶ Conversation ──renderDocument──▶ .html
                                     └──────renderJson──────▶ .json
```

The only new data the JSON renderer needs is what HTML threw away: the raw text behind
rendered markdown, and the structured tool input behind its display string. Both are
captured during normalization, already redacted, so every sink shares one security
boundary.

## Step 1: Start from an isolated branch

Keep the writer and its tests off `main` until the ticket is reviewed.

```bash
git switch -c feat/T13-implement-json-export
```

```text
Switched to a new branch 'feat/T13-implement-json-export'
```

Every later command now runs on this branch.

## Step 2: Let the type checker expose the wiring gap

Adding an `ExportFormat` union that includes `"md"` and `"json"` makes the old
single-file output resolver illegal: it can only promise an `html` path.

```bash
bun run typecheck
```

```text
$ tsc --noEmit
plugins/export-session.ts(1480,54): error TS2739: Type '{ html: string; }' is missing the following properties from type 'Record<ExportFormat, string>': md, json

Exit code: 2
```

The error points at the branch that returns one HTML path. The fix is not a cast — it
is to make output resolution format-aware. After that change the same command printed
only `$ tsc --noEmit`, with no diagnostics.

## Step 3: Run the focused JSON tests

The new file pins the canonical schema: text and reasoning keep both `text` and `html`,
the tool item keeps `name/status/duration/input/output/diff/attachments`, `files[]`
sums edits, secrets disappear when redaction is on, and `html,json` writes two files.

```bash
bun test plugin-tests/export-json.test.ts
```

```text
SUMMARY:
   12 pass
   0 fail
  Ran 12 tests across 1 file. [162.00ms]
```

Twelve tests cover the writer, the shared redaction path, multi-file aggregation, and
the file-writing path.

## Step 4: Run the whole suite once

```bash
bun test
```

```text
SUMMARY:
   140 pass
   0 fail
  Ran 140 tests across 10 files. [1437.00ms]
```

The original tests still pass alongside the new ones, so the additive fields
(`text`, `inputData`) did not disturb the HTML renderer.

## Step 5: Export a real session and read the archive

The demo built a two-turn conversation with reasoning and an `edit` tool, then exported
it as JSON. It printed the file path, byte size, and body:

```text
file: /var/folders/4q/6sn2ttm17rl7tw06_f4h69l40000gn/T/t13-demo-kIzWRe/exports/Test-20261205-073051.json
bytes: 1543
{
  "meta": {
    "title": "Test",
    "model": "demo/gpt-x",
    "directory": "/var/folders/4q/6sn2ttm17rl7tw06_f4h69l40000gn/T/t13-demo-kIzWRe",
    "created": "2023-11-14T22:13:20.000Z",
    "updated": "2023-11-14T22:13:30.000Z",
    "tokens": {
      "input": 10,
      "output": 20,
      "reasoning": 5
    },
    "cost": 0.0123
  },
  "messages": [
    {
      "index": 0,
      "role": "user",
      "timestamp": "2023-11-14T22:13:20.000Z",
      "items": [
        {
          "kind": "text",
          "text": "Hello **JSON**",
          "html": "<p>Hello <strong>JSON</strong></p>\n"
        }
      ]
    },
    {
      "index": 1,
      "role": "assistant",
      "timestamp": "2023-11-14T22:13:21.000Z",
      "items": [
        {
          "kind": "reasoning",
          "text": "Think before editing.",
          "html": "<p>Think before editing.</p>\n"
        },
        {
          "kind": "tool",
          "name": "edit",
          "status": "completed",
          "duration": 234,
          "input": {
            "path": "src/a.ts",
            "oldString": "old",
            "newString": "new"
          },
          "output": "Applied edit",
          "diff": "@@ -1 +1 @@\n-old\n+new",
          "attachments": []
        },
        {
          "kind": "text",
          "text": "Done.",
          "html": "<p>Done.</p>\n"
        }
      ]
    }
  ],
  "stats": {
    "turns": 2,
    "tools": 1,
    "files": 1
  },
  "files": [
    {
      "path": "src/a.ts",
      "additions": 1,
      "deletions": 1
    }
  ]
}
```

## How it fits

`loadConversation` remains the single pass. It keeps the raw text of text/reasoning
items and the structured tool input in `inputData`. `renderJson` applies the same
reasoning/files/redaction decisions and aggregates `files[]`; `exportCurrentSessionV2`
resolves one path per format and writes each artifact.

## Pitfalls

- **Redacting the rendered HTML is too late.** A secret would survive in JSON `input`
  even when HTML showed `[REDACTED: api key]`. Redact in normalization, before the
  split.
- **`--no-include-reasoning` must be parsed, not just honoured.** The writer filters
  reasoning items, but the command also has to pass `includeReasoning: false` so the
  reasoning HTML was never rendered.

## What you learned

Add renderers around the normalized model instead of growing the model.
Format-specific paths and filtering belong to the writer/wire-up layer, and redaction
belongs before the split so every sink inherits one boundary.

## Next

Proceed to T14 — Markdown writer.
