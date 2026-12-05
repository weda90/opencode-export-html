---
id: T12
title: Update HTML tests to rail markup
epic: html-redesign
status: done
depends: [T11]
branch: fix/T12-update-html-tests-to-rail
---

# T12 — Update HTML tests to rail markup

**Goal:** Rewrite all HTML-related test assertions to match the rail DOM from T11 (`aside.rail`, `data-ev`, `pre.diffsrc`, `data-theme-initial`, single `<script>`, etc.), so the full suite passes against the restored renderer.

**Scope:** in: update selectors and expectations in `plugin-tests/export-session.test.ts`, `plugin-tests/export-session-v2.test.ts`, `plugin-tests/export-session-v2-native.test.ts`; remove legacy assertions for `.wrap`, `.turn-user`, `.toolcard`, `edit-diff`, `diff-split-container`, `t-think` | out: test logic changes (only assertions)

**Output (runnable):**
`npx bun test plugin-tests/export-session*.test.ts` → all pass with new markup checks

**Acceptance:**
- [x] No test references `.wrap`, `.turn-user`, `.toolcard`, `edit-diff`, `diff-split-container`, `t-think`
- [x] Tests assert: `aside.rail#rail`, `ul.ol#outline > li > button`, `div#filters[data-f]`, `div#files > a`, `.keys`, `article.turn`, `details.think`, `section.tool`, `pre.diffsrc[data-file]`, `data-ev` counts, `data-theme-initial`
- [x] Single `<script>` tag present, Google Fonts preconnect + stylesheet links present
- [x] Redact banner renders when `opts.redact !== "none"` (meta shows action count, no `class="redact-banner"`)
- [x] All 80+ HTML tests pass (128 pass, 0 fail)
- [x] Typecheck clean (no errors)

**Tests:** `plugin-tests/export-session.test.ts`, `plugin-tests/export-session-v2.test.ts`, `plugin-tests/export-session-v2-native.test.ts`

**Refs:** T11 issue, docs/designs/template.html

**Run log:** All 128 tests pass across 9 files. TypeScript clean. No legacy selectors (.wrap, .turn-user, .toolcard, edit-diff, diff-split-container, t-think) referenced.