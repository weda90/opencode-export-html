# 02: Core identity — package.json, plugin id, exports, version

**What to build:** Change the public identity of the plugin without touching source filenames yet.

**Blocked by:** 01-merge-feat-branch

**Status:** done

- [x] `package.json`: `"name": "opencode-export-session"` (was `opencode-export-html`)
- [x] `package.json`: bump version to `2.6.0` with migration note in changelog section
- [x] `package.json`: `exports` map keys: `".": "./plugins/export-session.ts"`, `"./tui": "./plugins/export-session-tui.ts"`
- [x] `plugins/export-html.ts`: `Plugin.define({ id: "export-session", ... })`
- [x] `plugins/export-html.ts`: TUI plugin `id: "export-session.tui"`
- [x] `plugins/export-html.ts`: `<meta name="generator" content="opencode-export-session">`
- [x] `plugins/export-html.ts`: JSON `source: "opencode-export-session"` (forward-looking; JSON format not yet implemented)
- [x] `plugins/export-html.ts`: `EXPORT_TOOL_NAMES = ["export_session", "export_html"]` (keep legacy for filtering)
- [x] `plugins/export-html.ts`: `EXPORT_TOOL_MARKERS = ["\`export_html\`", "\`export_session\`"]` (keep legacy)
- [x] `plugins/export-html.ts`: `isExportHtmlPrompt()` unchanged (filters legacy `/export-html` prompts)
- [x] Run `bun install` → regenerates `bun.lock`
- [x] All tests pass (128 tests; 3 expected failures fixed in issue 04)