---
id: T09
title: Markdown writer + README updates + multi-file toast
epic: export-formats
status: done
depends: [T08]
branch: feat/T09-md-writer
---
# T09 — Markdown writer + README updates + multi-file toast

**Goal:** Complete MD writer with human-readable format, update README with `--format` docs, TUI status `files[]` handling, toast "N files exported".

**Scope:** in: MD writer implementation, README update for command/export_html tool, TUI status `files[]` handling, toast "N files exported" | out: JSON changes, HTML renderer

**Output (runnable):**
`/export-session --format md,html` → creates `.md` and `.html`; toast "2 files exported: test-session-20261128-143000.md, test-session-20261128-143000.html"

**Acceptance:**
- [ ] MD format: turn header `## N · role · HH:MM`, user text as paragraph, assistant text as paragraph, reasoning as `> **Reasoning**\n> content`, tool as `**Tool \`name\`** — status\n\n\`\`\`bash\n$ command\n\`\`\n\n\`\`\`text\noutput\n\`\`\`` or diff fence, annotations as `*step: X out / Y in · $cost*`
- [ ] Reasoning visible by default (no collapse), `--no-include-reasoning` removes
- [ ] Redacted values show `[REDACTED: label]` inline
- [ ] `--output` base path: `base.json`, `base.md`, `base.html` (no double extension)
- [ ] README `command/export-session.md` documents `--format json|md|html` and `--no-include-reasoning`
- [ ] TUI toast concatenates filenames when multiple

**Tests:** extend `plugin-tests/export-format.test.ts` with MD snapshot assertions

**Refs:** docs/templates/TEMPLATE-lesson.md (tutorial step format)

**Run log:** (agent fills, ≤10 lines: command + actual human-interpretable output sample)

**Notes/Risks:**
- MD must be verifiable by tutorial checker (verbatim command/output)
- Escape backticks in tool output for fences
- Keep writer independent from HTML renderer