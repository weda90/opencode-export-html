# TUI plugin resources

## Knowledge

- [OpenCode docs — Building TUI plugins](https://opencode.ai/docs/build/plugins/cli/)
  Official API reference for `setup`, `context`, routes, toasts, storage, keymaps, slots. Use for: anything the local types leave ambiguous.
- [OpenCode docs — Building plugins](https://opencode.ai/docs/build/plugins/)
  Explains parts (`.` / `./tui` / `./gui-experimental`), `package.json` exports, and how a package loads. Use for: how the TUI part is discovered.
- [OpenCode docs — Configure plugins](https://opencode.ai/docs/plugins/)
  Loading from `opencode.json(c)`, `cli.json`, local directories, and plugin IDs. Use for: why a TUI-only plugin goes in `cli.json`.
- `node_modules/@opencode/plugin/dist/tui/context.d.ts` (v2.0.32)
  The pinned type contract for `Context`, `UI`, `Data`, `ToastOptions`. Use for: exact signatures and return types.
- `node_modules/@opencode/plugin/dist/tui/plugin.d.ts`
  `Definition` and `define`. Use for: lifecycle shape (`setup` may return a cleanup).
- [Bun test docs](https://bun.sh/docs/cli/test)
  Runner used by `plugin-tests/`. Use for: writing a regression test for a toast change.

## Wisdom (Communities)

- [OpenCode Discord](https://opencode.ai/discord)
  Official chat. Use for: questions about unreleased API changes and plugin loading quirks.
- This repository's issue thread for the export plugin
  Use for: design decisions already made about the status file (T08/T09) before changing its schema.

## Gaps

- No public, versioned changelog for `@opencode/plugin/tui` yet. Diff the installed `.d.ts` files after an upgrade instead.
- No official guidance on cross-process status files; the atomic-write + poll pattern here is local practice, not documented API.
