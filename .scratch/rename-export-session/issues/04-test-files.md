# 04: Test file renames + import fixes + assertion updates

**What to build:** Rename test files to match new naming, fix all import paths, update assertions that check for old strings.

**Blocked by:** 03-source-files-internal

**Status:** done

- [x] Rename test files:
  - `plugin-tests/export-html.test.ts` → `plugin-tests/export-session.test.ts` (merged with existing feat branch file)
  - `plugin-tests/export-html-v2.test.ts` → `plugin-tests/export-session-v2.test.ts`
  - `plugin-tests/export-html-v2-native.test.ts` → `plugin-tests/export-session-v2-native.test.ts`
  - `plugin-tests/export-html-v2adapter.test.ts` → `plugin-tests/export-session-v2adapter.test.ts`
  - `plugin-tests/export-format.test.ts` → kept name, updated imports
  - `plugin-tests/export-tui.test.ts` → kept name, updated imports
- [x] Fix all import statements in test files to import from `../plugins/export-session.ts` etc.
- [x] Update assertions:
  - `expect((mod as any)?.id).toBe("export-session")`
  - Legacy format detection: `detectFormat(raw, "legacy-html.html")` → `"html"` (not `"export-html"`)
  - Self-export fixture still works (filters `/export-html` prompt and `export_html` tool)
- [x] All 128 tests pass (134 was pre-merge estimate; actual count after consolidation)