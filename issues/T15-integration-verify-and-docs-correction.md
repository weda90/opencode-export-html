---
id: T15
title: Integration verify + docs correction
epic: html-redesign
status: ready-for-agent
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
- [ ] Full test suite passes (100+ tests across all formats)
- [ ] Typecheck clean
- [ ] Multi-format export creates all requested files
- [ ] `docs/issues/T10-full-html-template-port.md`: status changed from `done` → `review` (or note added that it was reverted and re-done in T11/T12); acceptance checkboxes reflect current reality
- [ ] `docs/PLAN.md` status table: T10 = done (re-verified), T08/T09 = done (re-implemented), no stale "merged" notes
- [ ] README format table matches `--format html,md,json` behavior
- [ ] No references to "export-html" format in user-facing docs (only `html` canonical)

**Tests:** `plugin-tests/export-session*.test.ts`, `plugin-tests/export-format.test.ts`, `plugin-tests/export-tui.test.ts`

**Refs:** T11–T14, docs/PLAN.md, README.md

**Run log:** (to fill on completion)