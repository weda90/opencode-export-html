# 03: Source file renames + internal strings + import updates

**What to build:** Rename the three plugin source files and update all internal string constants; fix imports in tests and demo file.

**Blocked by:** 02-core-identity

**Status:** done

- [x] Rename files:
  - `plugins/export-html.ts` → `plugins/export-session.ts`
  - `plugins/export-html-tui.ts` → `plugins/export-session-tui.ts`
  - `plugins/export-html-tui-run.ts` → `plugins/export-session-tui-run.ts`
- [x] Update imports in renamed files (they import each other)
- [x] Update `demo-real.ts` import path
- [x] Internal string changes in `export-session.ts`:
  - Format detection: accept legacy `'export-html'` → treat as `'html'`; canonical format names are `'html'`, `'md'`, `'json'`
  - `EXPORT_STATUS_FILE = ".export-session.json"` (already correct)
- [x] Update TUI import in `export-session-tui.ts` to point to `export-session-tui-run.ts`
- [x] All tests pass (128 tests; imports fixed in issue 04)