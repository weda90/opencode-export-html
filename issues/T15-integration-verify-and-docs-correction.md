---
id: T15
title: Integration verify + docs correction
epic: html-redesign
status: done
depends: [T11, T12, T13, T14]
branch: fix/T15-integration-verify-and-docs-correction
---

# T15 — Integration verify + docs correction

**Goal:** Full suite green; correct the false "done" evidence for T10; align README format claims with reality; make `docs/PLAN.md` status table accurate.

**Scope:** in: run full test suite + typecheck; update `docs/issues/T10-full-html-template-port.md` (un-check false acceptances, add note about regression); update `docs/PLAN.md` status table; ensure README format table matches implemented formats; verify multi-format exports work together | out: implementation changes (done in T11–T14)

**Output (runnable):**
- `npx bun test plugin-tests/` → all pass
- `npx bun run typecheck` → clean
- `/export-session --format html,md,json --title "Integration"` → three files created, all valid

**Acceptance:**
- [x] Full test suite passes (100+ tests across all formats)
- [x] Typecheck clean
- [x] Multi-format export creates all requested files
- [x] `docs/issues/T10-full-html-template-port.md`: status changed from `done` → `review` (or note added that it was reverted and re-done in T11/T12); acceptance checkboxes reflect current reality
- [x] `docs/PLAN.md` status table: T10 = done (re-verified), T08/T09 = done (re-implemented), no stale "merged" notes
- [x] README format table matches `--format html,md,json` behavior
- [x] No references to "export-html" format in user-facing docs (only `html` canonical)

**Tests:** `plugin-tests/export-session*.test.ts`, `plugin-tests/export-format.test.ts`, `plugin-tests/export-tui.test.ts`

**Refs:** T11–T14, docs/PLAN.md, README.md

**Run log:**
- `npx bun test plugin-tests/` → 149 pass, 0 fail, 547 expect() calls across 11 files
- `npx bun run typecheck` → clean (`tsc --noEmit`, no output)
- `export_session({ format: "html,md,json", title: "Integration", output: "./exports/T15-integration" })` → three files: `.html` (298.1K), `.md` (174.8K), `.json` (239.6K); JSON parses (`stats: {turns:32, tools:45, files:5}`), Markdown opens with `# Integration` + `## 1 · user`, HTML has `aside.rail`, `#outline`, `#filters`, 32 `article.turn`, one `<script>`
- Docs corrected: T10 false-done note + re-verified run log; PLAN sequence/status rows for T08–T15; README format table, `--output` extensions, real JSON sample, test layout
- `grep -rn "export-html" README.md docs/PLAN.md` → no matches
- Installed plugin at `~/.config/opencode/plugins/export-session/` synced to repo `plugins/` (same bytes), so `/export-session` uses this code
- Lesson tooling: current rail DOM stores input in `pre.tool-input` and success in `class="st ok"`; `scripts/lib/session.mjs` now reads both (label may be localized). New test in `lesson-from-session.test.ts`
- Tutorial `docs/tutorials/T15-integration-verify-and-docs-correction.md` → `VERDICT PASS` (7 commands, 42 output lines)
- Session `docs/sessions/T15-integration-verify-and-docs-correction-session.html` exported from this conversation (348.3 KiB)