# opencode-export-session

An [OpenCode](https://opencode.ai) plugin that exports the current conversation to a single, offline-portable report (HTML by default, plus Markdown and JSON). All CSS/JS/theme are inlined and local images are embedded as data URIs, so the HTML file is self-contained and opens in any browser.

## Features

- **Self-contained output** — one `.html` file, no external assets, works offline.
- **Chat transcript** — user/assistant messages, tool calls, and reasoning (thinking) blocks rendered for review and learning.
- **Split diff cards** — `edit`, `apply_patch`, and `write` tool calls render as side-by-side diffs with syntax highlighting.
- **Code highlighting** — code blocks and tool output are syntax-highlighted.
- **Redaction (on by default)** — obvious secrets (API keys, tokens, `{env:VAR}` refs) are redacted before export.
- **Direct command** — `/export-session` exports immediately without a prompt, a model turn, or a session entry.
- **TUI progress and browser open:** the TUI companion shows an `Exporting session...` toast, then the saved path, and opens the report.
- **Full history after compaction:** the exporter reads the stored transcript instead of only the active post-compaction context.
- **Self-exclusion** — legacy export invocations (old command prompts and `export_session`/`export_html` tool calls) are stripped from the report, so exports never contain themselves.
- **Lesson-from-session skill** — bundled in `.opencode/skills/lesson-from-session`, turns an export into `docs/tutorials/<slug>.md` with every command and output verified verbatim against the session.
- **Themes** — `light`, `dark`, or `auto`.

## Versions

| Tag | OpenCode | Plugin API | Package |
|-----|----------|------------|---------|
| `v2.0.0` | V2 (2.0.x) | `@opencode/plugin` | `@opencode/plugin` |
| `v1.0.0` | V1 (1.x) | `@opencode-ai/plugin` | `@opencode-ai/plugin` |

`main` tracks the V2 plugin. V1 stays available at tag `v1.0.0`:

```bash
git checkout v1.0.0
```

## Install

Copy the plugin into your OpenCode config and register it:

```bash
mkdir -p ~/.config/opencode/plugins/export-session
cp plugins/export-session.ts ~/.config/opencode/plugins/export-session/index.ts
cp plugins/export-session-tui.ts ~/.config/opencode/plugins/export-session/tui.ts
cp plugins/export-session-tui-run.ts ~/.config/opencode/plugins/export-session/export-session-tui-run.ts
cp plugins/open-report.ts ~/.config/opencode/plugins/export-session/open-report.ts
cp -R .opencode/skills/lesson-from-session ~/.config/opencode/skills/
```

Add it to the `plugins` array in `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": ["./plugins/export-session"]
}
```

## Usage

The plugin registers a direct command and an `export_session` tool.

### `/export-session` (direct, nothing appended)

`/export-session` runs through an OpenCode command callback. It does not submit
a prompt, does not run a model turn, and does not append anything to the
session. In the TUI, the companion shows an `Exporting session...` toast, then
the saved path, and opens the report. The command itself stays silent when
called through the API.

```bash
/export-session
/export-session --theme dark --title "Release review"
/export-session --no-open --output ~/Desktop/report.html
/export-session --output ./exports
```

| Option | Description |
|--------|-------------|
| `--output <path>` | Output file (`.html`/`.htm`/`.md`/`.json`) or directory (created if missing) |
| `--theme dark\|light\|auto` | Color theme |
| `--include-reasoning` | Include thinking/reasoning blocks (already the default for every format) |
| `--no-include-reasoning` | Exclude thinking/reasoning blocks |
| `--format html\|md\|json` | Comma-separated export formats (default: html) |
| `--no-include-files` | Do not embed local files as data URIs (embedding is on by default) |
| `--no-redact` | Disable secret redaction |
| `--title <text>` | Override report title |
| `--open` | Open the report in the default browser (default for `/export-session`) |
| `--no-open` | Do not open the report |

Default output is `./exports/<title>-<timestamp>.html` under the session's
working directory (which may be a git worktree). Use `--output` to place it
elsewhere. A leading `~` expands to your home directory. If `--output` is a
directory (existing, missing, or ending in `/`), the default filename is
written inside it. A path ending in `.html`, `.htm`, `.md`, `.markdown`,
or `.json` is treated as a file; the extension must match the requested format.

### Export formats

`--format` picks one or more of `html`, `md`, `json` (comma-separated,
default `html`). Every format is written from a single session pass.

| Format | Contents | When to use |
|--------|----------|-------------|
| `html` (default) | One self-contained file: inlined CSS/JS/theme, images embedded as data URIs, opens in any browser | Reading, sharing, archiving a conversation |
| `md` | Transcript: `# title`, session/model header, `## <n> · role · time` per turn, reasoning as `> **Reasoning**` blockquotes, tool calls with status and fenced output | Notes, diffs in PRs, quick review |
| `json` | Full structured data: `meta`, `messages[].items[]` (text, tool, input/output, diff, attachments), `stats` | Scripting, `lesson-from-session` tutorials, anything that parses |

Reasoning blocks are included by default in every format; use
`--no-include-reasoning` to drop them.

With `--output base` (no extension) each format writes `base.json`,
`base.md`, or `base.html` — never a double extension like `base.md.md`. The
TUI toast lists every exported file ("N files exported: ...").

```json
{
  "meta": {
    "title": "...",
    "model": "anthropic/claude-sonnet-4-6",
    "directory": "/path/to/project",
    "created": "2026-12-05T00:52:29.753Z",
    "updated": "2026-12-05T00:52:29.753Z",
    "tokens": { "input": 1200, "output": 340, "reasoning": 90 },
    "cost": 0.0042
  },
  "messages": [
    {
      "index": 1,
      "role": "assistant",
      "timestamp": "2026-12-05T00:52:29.817Z",
      "items": [
        { "kind": "text", "text": "...", "html": "<p>...</p>" },
        { "kind": "reasoning", "text": "...", "html": "<p>...</p>" },
        { "kind": "tool", "name": "edit", "status": "completed", "duration": null, "input": {}, "output": "...", "diff": "..." }
      ]
    }
  ],
  "stats": { "turns": 2, "tools": 1, "files": 1 },
  "files": [{ "path": "server.ts", "additions": 1, "deletions": 0 }]
}
```

The `export_session` tool remains available to the model with the same options as
JSON tool inputs. Default output is `./exports/<title>-<timestamp>.html`, or
whichever path the tool caller provides. The tool does not open the report.

### Skill: `lesson-from-session`

Turn an export into a learner-driven tutorial at `docs/tutorials/<slug>.md`, verified
line-by-line against the session. JSON is preferred (Markdown drops non-shell
input).

```bash
export_session({ format: "json", output: "exports/<slug>" })
bash .opencode/skills/lesson-from-session/scripts/tutorial.sh docs/sessions/<slug>-session.html docs/tutorials/<slug>.md "Title"
node .opencode/skills/lesson-from-session/scripts/verify.mjs docs/tutorials/<slug>.md docs/sessions/<slug>-session.html
```

Long sessions: split into verified parts with `--parts N`, which writes
`<slug>-01.md` … `<slug>-NN.md` plus an index `<slug>.md`:
```bash
bash .opencode/skills/lesson-from-session/scripts/tutorial.sh --parts 5 docs/sessions/<slug>-session.html docs/tutorials/<slug>.md "Title"
```
Or render one turn range with `--from T95 --to T120`.

Done = the file exists **and** the verifier prints `VERDICT PASS` (for `--parts`, every part prints `VERDICT PASS`).
## Development

```bash
bun install
bun test          # all plugin-tests
bun run typecheck # tsc --noEmit
```

Tests use `bun:test` and cover slugify, HTML escaping, markdown rendering, redaction, document rendering, split diffs, self-exclusion, the V2 message adapter, `/export-session` argument parsing, the no-append command path, the export status file, the TUI toast watcher, and the browser command mapping.

## Layout

```
plugins/export-session.ts                    # server plugin
plugins/export-session-tui.ts                # TUI companion
plugins/export-session-tui-run.ts            # TUI status watcher
plugins/open-report.ts                       # platform browser opener
plugin-tests/export-session.test.ts          # core + diff + self-exclusion
plugin-tests/export-session-v2.test.ts       # V2 plugin shape
plugin-tests/export-session-v2adapter.test.ts # V2 message adapter
plugin-tests/export-session-v2-native.test.ts # V2-native tool payloads + attachments
plugin-tests/export-format.test.ts           # JSON/Markdown writers
plugin-tests/export-json.test.ts             # JSON schema + multi-format
plugin-tests/export-md.test.ts               # Markdown archive + multi-format
plugin-tests/export-tui.test.ts              # TUI status watcher + toasts
plugin-tests/test-buttons-rail.test.ts       # rail structure + buttons
plugin-tests/lesson-from-session.test.ts     # lesson-from-session skill
plugin-tests/open-report.test.ts             # browser command mapping
plugin-tests/fixtures/                       # test fixtures
.opencode/skills/lesson-from-session/        # skill: SKILL.md + scripts (digest/render/verify/tutorial)
```

## License

MIT
