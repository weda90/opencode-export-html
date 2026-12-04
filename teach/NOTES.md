# Notes

## Learner preferences

- Wants to be able to **change and maintain** `plugins/export-session-tui.ts`, not just read it. Chosen explicitly over a broad API tour, async-patterns focus, or a one-off walkthrough.
- Lessons in **Bahasa Indonesia**; code, identifiers, and file names in English.
- Explain **why before how**, then check recall with a quiz. Real repository artifacts beat invented examples.
- Keep each lesson under ~15 minutes.

## Workspace

- Root: `docs/teach/` (inside the `docs` worktree, branch `docs-tickets`).
- Shared stylesheet: `assets/course.css`; quiz widget: `assets/quiz.js` (no build step).
- Lessons: `lessons/NNNN-slug.html`; reference sheets: `reference/*.html`.
- `docs/PLAN.md` and the ticket loop still govern code work; this workspace only teaches.

## Working agreements

- Cite the pinned type definitions (`node_modules/@opencode/plugin/dist/tui/context.d.ts`) before the docs site when they disagree: the installed version wins.
- Never claim behaviour the tests or types do not show. If unsure, mark it as a question.
- Do not commit anything in `docs/` without approval (G1 gate).
