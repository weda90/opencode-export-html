---
ticket: T14
title: Implement Markdown export format
session: sessions/T14-implement-markdown-export-session.html
---

# T14 — A transcript you can paste anywhere

A browser report is great when you want to explore a session. It is awkward when you
want to paste a review into a pull request, drop a transcript into a ticket, or read the
conversation in an editor. A Markdown archive keeps the same turns and tool calls, but
as plain text that any tool can render.

## What you'll have

`--format md` writes `exports/<title>-<timestamp>.md`. The file opens with the session
metadata, then one section per turn (`## 1 · user · 10:00:00`), reasoning as quotes,
tool calls as headings with fenced diffs or JSON, a summary of changed files, and a
final line pointing back to the HTML report.

## Before you start

- A clean checkout with the existing HTML and JSON exporters
- `bun` on PATH (the lockfile is `bun.lock`)
- The previous ticket's test suite passing

## The idea

The exporter already turns session parts into one normalized `Conversation`. HTML and
JSON are renderers over that object; Markdown is a third renderer, not a third pass
over the session.

```
session parts ──normalize──▶ Conversation ──renderDocument──▶ .html
                                     ├──────renderJson──────▶ .json
                                     └───renderMarkdown──────▶ .md
```

Because normalization already applies redaction and reasoning filters, every format
inherits the same security boundary.

## Step 1: Start from an isolated branch

Keep the writer and its tests off `main` until the ticket is reviewed.

```bash
git switch -c feat/T14-implement-markdown-export
```

```text
Switched to a new branch 'feat/T14-implement-markdown-export'
```

Every later command now runs on this branch.

## Step 2: Pin the missing writer with a failing test

The new test imports `renderMarkdown` before it exists. That failure proves the test is
actually exercising the missing export instead of passing against the old code.

```bash
bun test plugin-tests/export-md.test.ts 2>&1 | tail -30
```

```text
bun test v1.4.5 (a7733435c)

plugin-tests/export-md.test.ts:

# Unhandled error between tests
-------------------------------
SyntaxError: Export named 'renderMarkdown' not found in module '/Users/weda90/Code/opencode_project/opencode-export-html/plugins/export-session.ts'.
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [68.00ms]
```

The red run names the missing function; nothing else in the suite is broken.

## Step 3: Add the renderer and wire every format to its writer

`renderMarkdown` builds the archive from the normalized conversation. It formats the
metadata block, numbers turns, quotes reasoning, maps a completed tool to `ok`, and
writes a `diff` fence for edits and a `json` fence for other tools. The export path now
writes whichever formats were requested instead of rejecting `md`.

```bash
bun run typecheck 2>&1 | tail -20
```

```text
$ tsc --noEmit
```

A clean typecheck means the new writer and the multi-format writer switch agree on the
same data types.

## Step 4: Run the focused Markdown tests

The six tests cover the metadata block, turn headers, reasoning on and off, both fence
types, the file list, redaction, and a three-format export.

```bash
bun test plugin-tests/export-md.test.ts 2>&1 | tail -40
```

```text
bun test v1.4.5 (a7733435c)

 6 pass
 0 fail
 36 expect() calls
Ran 6 tests across 1 file. [238.00ms]
```

The writer now produces the expected Markdown and writes the files to disk.

## Step 5: Run the whole suite once

The additive renderer must not change HTML or JSON behavior.

```bash
bun test 2>&1 | tail -15
```

```text
bun test v1.4.5 (a7733435c)

 146 pass
 0 fail
 539 expect() calls
Ran 146 tests across 11 files. [1492.00ms]
```

All original tests still pass alongside the new ones.

## Step 6: Read the archive a real export produced

The demo built a two-turn conversation with reasoning and an `edit` tool, exported it
with `--format md`, and printed the file to the terminal. This is what a reader sees.

```bash
cat /var/folders/4q/6sn2ttm17rl7tw06_f4h69l40000gn/T/t14-demo-rr7N63/exports/Test-20261205-074707.md
```

````text
# Test

**Model:** anthropic/claude-sonnet-4-6  **Directory:** /var/folders/4q/6sn2ttm17rl7tw06_f4h69l40000gn/T/t14-demo-rr7N63
**Created:** 2023-11-14T22:13:20.000Z  **Updated:** 2023-11-14T22:18:20.000Z
**Tokens:** 1,234 in · 567 out  **Cost:** $0.0012

---

## 1 · user · 22:13:20

Hello world

## 2 · assistant · 22:13:25

> **Reasoning**
> I need to greet the user.

### Tool: edit (ok, 123ms)

```diff
--- a/file.ts
+++ b/file.ts
@@ -1,3 +1,4 @@
+import foo from 'bar'
```

Hi there!

---

## Files changed
- `file.ts` (+1 −0)

---

> Exported by opencode-export-session — open `Test-20261205-074707.html` for interactive view
````

The report fits in one screen, the diff is still a real diff, and the closing line
points to the interactive version with the same timestamp.

## How it fits

`loadConversation` still runs once. `renderDocument`, `renderJson`, and `renderMarkdown`
are three independent views of the same `Conversation`; `exportCurrentSessionV2` asks
the output resolver for one path per selected format and writes each body in turn.

## Pitfalls

- **Showing the raw status.** Tools report `completed`, but a reader expects `ok`.
  Without `mdStatus`, the heading says `completed` and reads like an internal state
  name. Map the status in the writer.
- **Closing a fence too early.** A diff that contains three backticks would end the
  code block. `mdFence` counts the longest backtick run and adds one more.
- **Generating a second timestamp for the toast.** Calling the filename helper again
  can name a different minute than the file just written. Derive the HTML name from
  the `.md` path passed to the renderer.

## What you learned

Each export format is a pure renderer over the normalized conversation. Add a renderer
and a path, keep filtering and redaction before the split, and every format stays
consistent without a second session pass.

## Next

Proceed to T15 — integration verification and docs correction.
