# 05: README, install docs, remove deprecated command shim

**What to build:** Update all user-facing documentation to use new names; remove the deprecated `/export-html` shim file.

**Blocked by:** 03-source-files-internal

**Status:** ready-for-agent

- [ ] `README.md`:
  - Title: `opencode-export-session`
  - Install path: `~/.config/opencode/plugins/export-session/`
  - Plugin registration: `"plugins": ["./plugins/export-session"]`
  - All code blocks: `export-session.ts`, `export-session-tui.ts`, `export-session-tui-run.ts`
  - Usage examples unchanged (tool `export_session`, command `/export-session`)
- [ ] `command/export-html.md`: **DELETE** (deprecated shim, no longer needed)
- [ ] Verify install instructions work with new paths
- [ ] No broken links in README