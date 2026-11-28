---
ticket: T09
title: Markdown writer + README updates + multi-file toast
session: sessions/T09-md-writer-session.html
---

# T09 — Export Markdown from the same pass as JSON and HTML

You used to get only HTML (or JSON) from a single export pass. Now you can ask for Markdown too — `--format md,html` writes both from one `loadConversation` pass — and the TUI toast lists every file written instead of just the first one.

## What you'll have

A `exports/` directory containing one file per requested format — for example `session-20261128.md` and `session-20261128.html` — plus a `.export-session.json` status file whose `files[]` array lists every path written. The Markdown file is human-readable: `## N · role · HH:MM` turn headers, user and assistant text as paragraphs, reasoning as `> **Reasoning**` blockquotes (visible by default), tool calls as `**Tool \`name\`** — status` with bash/text fences, and annotations as `*step: X out / Y in · $cost*`.

## Before you start

- You're on branch `feat/T09-md-writer` (or `master`).
- The plugin is installed (`bun install` has run).
- You can run `bun test` and `bun run typecheck`.

## The idea

One normalized `Conversation` feeds every format. `writeJson` (T08) writes canonical JSON; `writeMd` writes human-readable Markdown. A shared `exportBasePath` helper turns `--output` into a base path (extension stripped, so no double extension like `base.md.md`), and each format appends its own suffix. The TUI status type gains `files[]` and the done toast concatenates filenames: `N files exported: a.md, b.html`.

## Step 1: Write the failing Markdown tests first

Without `writeMd`, any MD export test fails at import. Add a `describe("MD export")` block with snapshot assertions for turn headers, reasoning blockquote, tool fences, annotations, redaction, `--no-include-reasoning`, and `--output` base path.

```bash
bun test plugin-tests/export-format.test.ts
```

```text
SyntaxError: Export named 'writeMd' not found in module '.../plugins/export-html.ts'.
```

`writeMd` doesn't exist yet — that's the RED signal. Now implement it.

## Step 2: Add `writeMd` and shared path helpers

Add `stripExtension`, `exportBasePath`, `hhmm`, `escapeMdInline`, and `writeMd` to `plugins/export-html.ts`. `writeMd` walks `conv.messages`, emits `## N · role · HH:MM`, text paragraphs, `> **Reasoning**` blockquotes (skipped when `includeReasoning` is false), tool cards as `**Tool \`name\`** — status` with `$ command` bash fence and output text fence, `*annotation*` lines, and a footer. Redacted raw text surfaces as `[REDACTED: label]` inline. `--output base` writes `base.md` (never `base.md.md`).

```bash
bun test plugin-tests/export-format.test.ts -t "MD export"
```

```text
21 pass
1 fail
```

The remaining failure was an assertion mismatch (`$ Read file` vs `$ cat test.ts` — `read` has no shell command, so it falls back to the tool title). Aligning the expectation with the real data model makes the block green:

```text
102 pass
0 fail
```

## Step 3: Wire `md` into the export loop and base path

Add an `md` branch beside `html` and `json` in `exportCurrentSessionV2`, and repoint `resolveOutput` to `exportBasePath(opts, cwd, meta) + ".html"` so HTML also uses the shared base path. Add `--no-include-reasoning` parsing (sets `includeReasoning: false`).

```bash
bun test
```

```text
103 pass
0 fail
391 expect() calls
Ran 103 tests across 8 files.
```

```bash
bun run typecheck
```

```text
$ tsc --noEmit
```

Typecheck is clean.

## Step 4: Make the TUI toast list every exported file

Extend `ExportStatus.done` with an optional `files: string[]`. In `checkExportStatus`, when `files` is present, build the toast message as `N files exported: f1, f2`; when absent, fall back to the single `file`. Add a test asserting the concatenated message.

```bash
bun test plugin-tests/export-tui.test.ts
```

```text
✓ export status toasts > done toast concatenates filenames when multiple files were exported
```

## Step 5: Document `--format` and verify end to end

Update `README.md` and `command/export-html.md` to document `--format json|md|html` and `--no-include-reasoning`, plus the base-path rule and multi-file toast. Then run the real demo with `json,md,html`:

```bash
bun run demo-real.ts
```

```text
✅ Demo output written to: /Users/weda90/Code/opencode_project/opencode-export-html/demo-output
```

`demo-output/exports/demo-session-*.md`:

```text
# Demo Session

_Session ses_demo · model opencode · generated 11/28/2026, 10:02:34 PM_

## 1 · user · 22:02

Help me plan a new React dashboard

## 2 · assistant · 22:02

> **Reasoning**
> The user wants a React dashboard. I should suggest a stack and folder structure.

**Tool `write`** — completed

```bash
$ dashboard.tsx
```

```text
Written 5 lines
```
```

And the status file:

```text
"2 files exported: .../demo-session-....md, .../demo-session-....html"
```

MD, JSON, and HTML all exist side by side; the toast concatenates both names.

## How it fits

```
Conversation ──▶ loadConversation ─────────────────┐
                                                  ├─▶ writeJson ──▶ base.json
                                                  ├─▶ writeMd   ──▶ base.md
                                                  └─▶ renderDocument ──▶ base.html
                                                      │
                                                      └─▶ .export-session.json (files[])
                                                          └─▶ TUI toast: "N files exported: ..."
```

`exportBasePath` owns the output location; each writer appends its own suffix; `files[]` collects every path; the TUI renders the list.

## Pitfalls

**Writing `base.md.md` by appending `.md` to an `--output` that already has an extension.** The `--output` value is treated as a base: its extension is stripped (`stripExtension`) before the format suffix is added, so `--output report.html` produces `report.md`, not `report.html.md`. Always test with an `--output` that has a different extension than the format.

**Forgetting that `read` has no shell command.** `toolToShellCommand` returns null for `read`, so `writeMd` falls back to the tool title (`$ Read file`), not a fabricated `$ cat test.ts`. Match the assertion to the real data model, not to what you wish the command were.

## What you learned

One normalized conversation can feed any number of writers. Keep the format-specific writers independent (`writeMd` doesn't touch the HTML renderer), share only the output-path logic, and let the status file carry `files[]` so the UI can report every artifact without knowing which formats were requested.

## Next

Proceed to T10 — full-html-template-port.
