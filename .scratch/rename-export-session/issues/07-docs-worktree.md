# 07: docs/ worktree — PLAN.md, issues, tutorials

**What to build:** Update the documentation worktree (separate git worktree on branch `docs-tickets`) to use new names. Only living docs (PLAN.md, issues) — **do not** modify historical session exports or tutorials (they're terminal artifacts).

**Blocked by:** 01-merge-feat-branch (can run in parallel with 02-06)

**Status:** ready-for-agent

- [ ] `git -C docs checkout docs-tickets`
- [ ] `docs/PLAN.md`: Replace `export-html` with `export-session` in Scope, Interfaces, Sequence table (1 occurrence)
- [ ] `docs/issues/T08-format-json-md.md`: Update references (2 occurrences)
- [ ] `docs/issues/T09-md-writer.md`: Update references (2 occurrences)
- [ ] `docs/issues/T10-full-html-template-port.md`: Update references (2 occurrences)
- [ ] **DO NOT MODIFY**: `docs/sessions/*.html`, `docs/tutorials/*.md` (historical artifacts)
- [ ] `git -C docs commit -m "docs: rename export-html → export-session in living docs"`
- [ ] `git -C docs push` (ask for approval per G3 gate)