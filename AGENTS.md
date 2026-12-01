# agent.md

Project: OpenCode session export plugin (HTML/Markdown/JSON). Owner is a learner: build AND teach.
Docs live in `./docs` = separate git worktree, branch `docs-tickets`, docs only (no code/binaries).

## ./docs layout
`PLAN.md` (scope, interfaces, sequence + status table) · `issues/` T<NN>-<slug>.md · `tutorials/` T<NN>-<slug>.md · `research/` · `sessions/` (terminal tool exports, tutorial source; never hand-written) · `templates/` · `agents/`

`docs/PLAN.md` is the single source of execution. The root `PLAN.md` is the read-only design reference from the Claude discussion: never edit it, never take status from it. If they disagree, `docs/PLAN.md` wins.

## Read on demand (don't read unless the trigger applies)
| Trigger | Read |
|---|---|
| create/remove worktree, commit docs | `docs/agents/worktree.md` |
| run package/test/lint commands, first setup | `docs/agents/stack.md` |
| write a tutorial | `docs/agents/tutorial.md` |
| asked to research | `docs/agents/research.md` |
| implement UI/visual | `docs/agents/design.md` + matching mockup in `docs/designs/` |
| **bug fixing, reproduce, verify, commit** | `docs/agents/bug-fixing.md` |

## Ticket loop (one issue at a time)
1. Read the `docs/PLAN.md` status table and that issue only.
2. Set the issue to `status: doing` (ask the user before the docs commit).
3. Create branch `<TID>-<slug>` in the main checkout. Docs stay in the `./docs` worktree (`docs-tickets`).
4. Implement ONLY the issue Scope. Test first when cheap.
5. Run Acceptance. Put a ≤10-line run log in the issue, including visible output examples for the user (humanize testing).
6. Export the session with the tool's export command (e.g. `/export`) to `docs/sessions/<TID>-<slug>-session.html` (`<TID>-<slug>.md` only when the tool exports Markdown). The export is a terminal tool artifact: never hand-write or reconstruct it.
7. Write the tutorial from `docs/templates/TEMPLATE-lesson.md`, following the step order and copy-pasted command output of that session export.
8. Show the diff summary and the exact commit plan: files, branch, message. Then **END THE TURN** and ask for approval. Call no git write command in this turn.
9. Only after the user's next message explicitly approves: commit code and docs (session export + tutorial) separately, then set `status: review`.
10. STOP. Tell the user what to try. Wait. Only after the user confirms: `done`.
11. `done` → check all Acceptance items in the issue, commit the issue (G1), then move to the next issue.

## Rules
- **Git gates (ABSOLUTE):** every git write command is gated. A gate is satisfied only by an explicit user message in this conversation approving that exact action. An earlier approval, a plan, a summary, or your own judgement never satisfies a gate.
  - **G1 commit** (`git commit`, `git -C docs commit`): show the diff summary and message, end the turn, wait for approval.
  - **G2 merge** (`git merge`): only after the user confirms `done` for that issue.
  - **G3 push / tag** (`git push`, `git tag`): ask every time; `git push` is blocked by project config.
  - **G4 work loss** (`git reset --hard`, `git stash`, `git branch -d`, `git worktree remove`): ask every time. Keep the `<TID>-<slug>` and `feat/*` branches.
  - **G5 done**: change `status: done` only after the user says `done`.
  These gates are also enforced in `opencode.jsonc` (`permissions`): commit/merge/tag/stash/branch-delete → `ask`, push/reset-hard → `deny`.
- **Confirm tickets & plan:** Before creating or updating an issue or `docs/PLAN.md`, show the draft to the user for review and approval.
- Docs and code never share a branch. Docs live only in the `./docs` worktree (branch `docs-tickets`); never commit docs from a code branch. Edit docs only through `git -C docs ...` (no docs path inside a code worktree).
- **Bug loop:** `REPRODUCE → ISOLATE → FIX → VERIFY → DOCUMENT → COMMIT`. Cannot reproduce → stop and ask. Fix only the root cause, on branch `fix/<TID>-<slug>` from `feat/<TID>-<slug>` (never from `master`). Run all tests plus lint/typecheck before claiming the fix.
- **Plan is frozen.** Don't add, split, or reorder issues without asking.
- **`docs/PLAN.md` is the execution plan.** It holds scope, interfaces, sequence, and the status table. Root `PLAN.md` is design reference only (read-only). Status and acceptance evidence live in the issue; don't add checklists to `docs/PLAN.md` beyond the status table.
- **Terminal-generated first (see stack.md):** Detect the toolchain from the repo (manifest + lockfile) and use that CLI for everything it can produce. Never hand-write:
  - project scaffold, dependencies, lockfiles → the ecosystem CLI (e.g. `pnpm`, `cargo`, `go mod`, `uv`, `composer`, `mvn`/`gradle`)
  - generated artifacts (bundles, build output, codegen) → edit the source, then run the generator
  - formatter/lint output, session exports, checksums → run the command
  Put the exact generator command in the issue run log.
  One package manager per ecosystem (the lockfile decides; never mix npm/yarn/pnpm, pip/uv/poetry).
  Allowed hand-writes (no CLI exists): tool-specific manifest fields (e.g. Node `dsh.*`, `exports`, `files`), config files (`cordis.patch.yml`, `.gitignore`), docs/issues/tutorials, and ecosystems without an add-dependency command (Maven/Gradle: edit the build file, then run it to resolve).
  Missing CLI (`command -v <tool>`) → report and stop; never fall back to hand-writing.
- **Tutorial comes from the session:** the tutorial's steps, commands, and outputs are taken from the session export in `docs/sessions/`, never from memory. Quoted commands and output must match that export verbatim — verify before handing over (`.opencode/skills/lesson-from-session/scripts/verify.mjs` when present).
- **Learner mode:** simple, readable code; name new concepts in the tutorial; no unrequested features or refactors.
- **Config over constants:** no hard-coded paths, keys, endpoints.
- **Humanize Testing (Mandatory):** Verifications must NOT rely solely on automated logic assertions (`PASS`, green checkmarks, exit code 0). Every test run and issue Run Log MUST include visible, human-interpretable proof demonstrating the ticket's actual purpose and end-user value (e.g. sample formatted Markdown excerpt, real file written to disk with size/path, pretty-printed JSON block with realistic dialogue, HTML rendering preview, or visible UI action). The user must be able to visually verify that the feature works as intended from a human perspective.
- **Tutorial as Real-Human Guide:** Tutorials (`docs/tutorials/<TID>-<slug>.md`) must provide a tangible real-human perspective. Rather than abstract code dumps, each tutorial must explain the user-facing scenario, what a person actually sees at each step, and include concrete, human-readable terminal/file outputs.
- **English only:** AGENTS.md, PLAN, issues, tutorials, research notes, code, tests, commit messages, and identifiers MUST be written in standard English. Use clear, concise technical English (imperative verbs, exact paths, unambiguous acceptance criteria). Only chat replies to the user may follow their language.
- **Blocked:** ask max 1 question; otherwise state the assumption in one line and continue.
- **Honesty:** report real output; say if a test fails or is skipped; never mark `done` without user confirmation.
- **Merge after done:** after `done` and the user's explicit approval (G2), merge the branch into `master`. No per-issue code worktree cleanup; keep the `<TID>-<slug>` branch as history (never `git branch -d`).
- **Checklist on done:** when the user confirms `done`, check all items in the issue's **Acceptance** checklist (change `- [ ]` to `- [x]`), then commit the issue.

## Token budget
Read only what's needed (`rg`, `head`, line ranges). Don't re-read what you just wrote. Replies ≤8 lines after an issue. Issues ≤30 lines, tutorials ≤220 lines (5–8 steps), research ≤40.

## Done =
Output command runs · Acceptance checked · tests pass, lint clean · run log filled · session exported · tutorial written from session · docs and code committed separately · user confirmed.
