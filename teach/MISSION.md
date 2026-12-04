# Mission: Maintain the export-session TUI plugin

## Why

The owner of `opencode-export-session` needs to keep `plugins/export-session-tui.ts` working while the exporter grows. Today the TUI part is a black box: it polls a status file and shows toasts, and any change risks stale paths, toast spam, or a timer that never stops. The goal is to change it deliberately instead of by trial and error.

## Success looks like

- Read `plugins/export-session-tui.ts` and explain the runtime effect of every line.
- Predict which toast appears for a given `exports/.export-session.json`.
- Add or rename a status field in both writer and reader without breaking dedupe or cleanup.
- Debug a missing toast down to one of four boundaries: writer, path, route, or dedupe key.
- Extend the plugin (new status, new destination, richer toast) and keep `plugin-tests/export-tui.test.ts` green.

## Constraints

- Lessons and reference sheets are written in Bahasa Indonesia; code, identifiers, and commit messages stay in English.
- Short sessions, one tangible win per lesson, grounded in this repository's real files.
- Teaching workspace lives at `docs/teach/` inside the docs worktree.
- No git writes without explicit approval (project rule).

## Out of scope

- The whole OpenCode plugin platform (server hooks, GUI, RPC).
- HTML renderer internals and the T10 template port.
- Rewriting the polling design; the file bridge stays as-is.
