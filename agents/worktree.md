# worktree.md

## Setup once (from main checkout root, git ≥2.42)
- `git worktree add --orphan -b docs-tickets docs`
- `echo "docs/" >> .git/info/exclude` (main checkout ignores the nested docs worktree)
- Then add `agent.md`-referenced folders: `issues research sessions templates agents`

## Per issue
- Docs: edit in `./docs` (worktree `docs-tickets`), commit via `git -C <main>/docs`.
- Code: create branch `<TID>-<slug>` in main checkout, commit there. No code worktree per issue needed.
- After `done`: merge branch to master. Keep branch, do not `git branch -d`.

## Code commits (tiles + tasks)
- **Confirmation:** NEVER commit automatically. Always show the task diff/summary and ask the user to confirm before running `git commit`.
- Format:
  ```
  <type>(<TID>): <short summary>

  - task 1
  - task 2
  ```
  Types: `feat`, `fix`, `refactor`, `test`, `chore`
- Tile commit: `feat(T03): add CLI scaffold for session export` + bullet tasks
- Task commit: `chore(T03): wire CLI to SQLite backend` + bullet tasks
- Each tile or task group → one commit; no mixed-type commits.
- Check: `git worktree list` shows `docs` on `docs-tickets` and one `feat/*` per active issue.

## Docs commits
- **Confirmation:** NEVER commit automatically. Always confirm with the user before a docs commit.
- `git -C <main>/docs add -A && git -C <main>/docs commit -m "docs(<TID>): <what>"`
- One docs commit per state change (doing / review / done) or tutorial.
- Check: `git worktree list` shows `docs` on `docs-tickets` and one `feat/*` per active issue.

## Never
- Commit code or docs without the user's explicit confirmation and permission.
- Docs files in a code branch, code files in `docs-tickets`.
- Edit docs via a path inside a code worktree.
- Force-remove a worktree with uncommitted work; ask the user.