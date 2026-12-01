---
name: lesson-from-session
description: Produce a learner-driven manual replaying a session's tool calls. Input: a session export (JSON preferred). Output: docs/tutorials/<TID>-<slug>.md, verified with VERDICT PASS. This skill writes the file — do not answer with only a description of the process.
---

# Lesson From Session

**What it does:** turns a session export into `docs/tutorials/<TID>-<slug>.md`. Each tool call becomes one step, replayed in order with its full command and output. Prose is yours; commands, file contents, and output are not.

```
mine the export → pick the beats → pull exact text → write the lesson → verify → shape
```

## Contract

| | |
|---|---|
| **Input** | A session export: `session.json` (preferred), `session.md`, or `session.html` |
| **Output** | `docs/tutorials/<TID>-<slug>.md` |
| **Done** | file exists **and** `verify.mjs` prints `VERDICT PASS` |

If the export parses to `unknown · 0 turns · 0 tool calls`, switch formats (JSON ↔ MD) — never end the turn with a question about the export.

## Do this now

Run exactly these four steps. The only thing you choose is the output path.

1. **Export** (tool call, not a shell command):
   ```
   export_session({ format: "json", output: "exports/<slug>" })
   ```
   Prefer JSON — it keeps full write/edit input. Markdown drops non-shell input (`write`/`edit` show only `$ {`).

2. **Generate** one command (works from any cwd):
   ```
   bash <skill>/tutorial.sh <session.json> <out.md> [title]
   ```
   where `<skill>` = `.opencode/skills/lesson-from-session/scripts` and `<out.md>` = `docs/tutorials/<TID>-<slug>.md` unless you name another path.
   - `--from T95 --to T120`: only render/verify turns 95–120 (useful for resuming).
   - `--parts N`: split a long session into N turn ranges, writing `<out>-01.md` … `<out>-NN.md` plus an `<out.md>` index. Every part is verified independently.

3. **Read VERDICT.** On `FAIL`, fix `<out.md>` at the line numbers shown and rerun step 2. Do not edit the session.

**Never hand-write a tutorial.** The file must be produced by `tutorial.sh` from the session export so every command and output is verbatim. `verify.mjs` now also rejects a lesson whose header step count doesn't match its `## Step` headings, or whose last fence is never closed (a truncated file). If a session is too long for one readable file, use `--parts` — do not split or truncate by hand.

4. **Reply** with the output path and the PASS line. Done = file exists AND `VERDICT PASS`.

## Supported exports

Plugin formats (pass to `export_session` `format`):

| Format | Notes |
|---|---|
| `json` | full input/output preserved (preferred) |
| `md` | `## N · role · HH:MM` + `**Tool \`x\`** — status` + fences |
| `html` | single-file offline report (default) |

Shapes the parser detects (auto-detected from content):

| Shape | Notes |
|---|---|
| `export-json` | this repo's JSON export |
| `json` | `/export` JSON: `{messages:[…]}`, `{parts:[{type:"tool"}]}`, or an array |
| `export-md` | this repo's MD export |
| `markdown` | `## User` / `## Assistant` + fenced blocks; shell fence = command |
| `export-html` | `<article class="turn">` + `<section class="tool">` |

The scripts print `format  json · 81 turns · 74 tool calls` so a wrong guess is visible. Anything unparseable exits 2 instead of passing.

## Detail tiers

| tier | one-line summary | full detail |
|---|---|---|
| shell / tool call | full command + verbatim output | |
| write | path + full file content exactly as written | |
| edit | path + only the changed region (diff), never the whole file | |
| read / delete / grep / glob / list / browser / MCP | one line, no detail | |

## Step rules (enforced by render.mjs)

- **Success only.** A step exists only for calls whose status is `completed`/`success`/empty. Failed, cancelled, and pending calls are excluded (counted in the header).
- **Edits show before/after.** Prefer the export's unified diff; otherwise derive Before/After from `oldString`/`newString`. Never paste the whole file.
- **No git-history steps.** Read-only git (`log`, `show`, `diff`, `status`, `branch`, `blame`, `reflog`) is skipped; `--include-git` keeps them. `git add`/`commit`/`checkout -b` stay.
- **Standalone.** No `T81.1` anchors, no "see git log", no references to the session. A reader must be able to do every step by hand.
- **Narration.** The session's own assistant sentences are kept as one italic line above the relevant step.

## Quoting rules the checker cannot enforce

- **Fence by origin.** Shell → `bash`. A browser/eval result is output only: quote it in a `text` or `console` fence with no command above it.
- **Diagrams and sample code use a bare fence** (```` ``` ````). A `text` fence is read line-by-line as terminal output, so a diagram there will be reported as fabricated.
- **Output containing a fence** needs a four-backtick outer fence, or the first inner fence ends your block.
- **Never quote visibly corrupt output** (lost quotes, collapsed columns). Describe it in a sentence and show a cleaner command.
- **A `write` step quotes the whole file; an `edit` step quotes only the changed region.** Never quote disk state instead of what the session wrote.

## Verify

```
node <skill>/scripts/verify.mjs <lesson.md> <session.{html,json,md}>
```

Fails on: a command that never ran, a heredoc standing in for a file the session wrote with an editor tool, any output line not verbatim in some tool output. Exit code 1 = findings to fix; exit code 2 = export unparseable, nothing checked.

**Project shape wins.** If the repository has its own lesson template or writing rules, follow those for structure and length. This skill governs only what must be true of the text you paste.
