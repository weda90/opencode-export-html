# bug-fixing.md

Mandatory rules for fixing bugs from execution and documenting them.

## 1. Bug Fix Loop

**Every bug must go through this flow:**

```
REPRODUCE → ISOLATE → FIX → VERIFY → DOCUMENT → COMMIT
```

### 1.1 REPRODUCE (Required)
- Run the failing command (test, build, lint, CDP, etc.) until the error appears **with original output**.
- Record the full error message (stack trace, line number, file).
- If you cannot reproduce → **STOP**, ask the user.

### 1.2 ISOLATE (Required)
- Use `superpower-systematic-debugging` skill for root cause analysis.
- Identify: file, function, line causing the bug.
- Write a one-line hypothesis: "Bug caused by X in file Y line Z".

### 1.3 FIX (Required)
- **Fix only the root cause**, no unnecessary refactoring.
- Create branch `fix/<TID>-<slug>` from `feat/<TID>-<slug>` branch (not from master).
- Changes must be minimal, readable, testable.

### 1.4 VERIFY (Required)
- Run **all project tests** (`npm test`), not just the failing test.
- Run **lint/typecheck** (`npx tsc --noEmit`, `pnpm lint`).
- Run **manual acceptance** (CDP, CLI, etc.) per issue.
- **All must PASS** before proceeding.

### 1.5 DOCUMENT (Required)
Update issue file (`docs/issues/T<NN>-<slug>.md`):
- `fixed_branch: fix/<TID>-<slug>` in frontmatter
- **Run log** ≤10 lines: command + actual output summary
- **Notes/Risks**: root cause, what was fixed, lesson learned

### 1.6 COMMIT (Required)
- **Code commit** in `fix/<TID>-<slug>` branch:
  - Format: `fix(T05): fix escapeHtml no-op and missing .stat element`
  - Bullet tasks (max 3-5)
- **Docs commit** in `docs-tickets` worktree:
  - `docs(T05): update run log and notes for escapeHtml fix`
- **Both separate**, never mixed.

---

## 2. Fatal Prohibitions (Strictly Forbidden)

| Prohibition | Consequence |
|---|---|
| Commit directly to `master` | History broken, review impossible |
| Fix bug without reproducing first | Fix based on assumption, bug may persist |
| Skip lint/test after fix | New bugs can slip in |
| Edit docs via code worktree path | Docs and code mixed in same branch |
| Delete `feat/` branch after merge | History lost, cannot trace |
| Push without user confirm `done` | Violates learner mode |
| Change `status: done` before user confirm | False positive |

---

## 3. Git Worktree Rules for Bug Fix

```
Main checkout (master)
├── docs/  ← worktree: docs-tickets branch
└── .worktree-temp/
    ├── T05/  ← worktree: feat/T05-html-renderer branch
    └── T05-fix/  ← worktree: fix/T05-escape-html-bug branch
```

- Bug fix **always** in branch `fix/<TID>-<slug>` derived from `feat/<TID>-<slug>`
- After `done` + user confirm:
  1. Merge `fix/` → `feat/` (fast-forward)
  2. Merge `feat/` → `master`
  3. `git worktree remove` for both worktrees
  4. **`feat/` branch KEPT** (`git branch -d` FORBIDDEN)

---

## 4. Commit Message Format

### Code (in feat/fix branch)
```
<type>(<TID>): <short summary>

- task 1
- task 2
- task 3
```
Types: `feat`, `fix`, `refactor`, `test`, `chore`

### Docs (in docs-tickets)
```
docs(<TID>): <what changed>
```
Example: `docs(T05): update run log and notes for escapeHtml fix`

---

## 5. Checklist Before Claiming "Done"

- [ ] Error reproduced with original output
- [ ] Root cause identified (one-line hypothesis)
- [ ] Fix in branch `fix/<TID>-<slug>`
- [ ] `npm test` → ALL PASS
- [ ] `npx tsc --noEmit` → No errors
- [ ] `pnpm lint` → Clean
- [ ] Manual acceptance PASS (CDP/CLI)
- [ ] Issue file updated: `fixed_branch`, run log, notes
- [ ] Code commit + docs commit separate
- [ ] User confirm "done"
- [ ] Session export to `docs/sessions/`

---

## 6. Emergency: Bug Blocker

If bug **cannot be fixed** in 3 rounds:
1. Set issue `status: blocked`
2. Fill `blocked_reason`: concrete condition that persists (not "hard" or "needs time")
3. Ask user: change scope, add dependency, or stop

---

## 7. Complete Example (T05)

**Bug:** `SyntaxError: Unexpected token '...'` + `TypeError: Cannot set properties of null`

**Hypothesis:** `escapeHtml()` no-op → `<script>...JS...</script>` in diff content not escaped → break out of `<pre>` → executed as real JS. `.stat` element missing in header template.

**Fix branch:** `fix/T05-escape-html-bug` from `feat/T05-html-renderer`

**Changes:**
- `src/render/html.ts` line 496-503: `escapeHtml()` proper entities
- `src/render/html.ts` line 509: inline `esc()` proper entities
- `src/render/html.ts` line 454: add `<span class="stat"></span>`

**Verify:** 41/41 test PASS, tsc clean, CDP zero console errors

**Docs:** Updated T05 issue with `fixed_branch`, run log, notes

**Commit:**
- Code: `fix(T05): fix escapeHtml no-op and missing .stat element`
- Docs: `docs(T05): update run log and notes for escapeHtml fix`

**Merge:** fix → feat → master, worktree removed, feat branch kept.