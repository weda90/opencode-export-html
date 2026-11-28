# tutorial.md

Write `docs/tutorials/<TID>-<slug>.md` from `docs/templates/TEMPLATE-lesson.md`. Standard English. The reader is learning from zero, not looking up commands.

## Source
- The session export in `docs/sessions/<TID>-<slug>-session.html` is generated first (ticket loop step 6) and is the only source for steps, commands, and outputs.
- Work from an extracted digest of that export, not from the raw file and never from the existing tutorial. Follow the real order of what happened; drop dead ends only when one line says why.
- Copy commands and output verbatim. Never retype from memory, never read an output out of a source file, never elide a path (`.../golden` is altered output). If the export lacks a value, write `[not tested]`.
- Do not teach a method the session did not use: if a file was written with the editor tool, do not present a heredoc as the step. Do not quote a command whose scratch file was deleted later.

## Shape
- Open with the pain, not with the repository. No branch name, file path, or "prerequisite" in the first paragraph.
- Explain the one idea before the steps that depend on it.
- Each step: why it exists → the command → the real output → what the reader now sees.
- Close with how the pieces fit, pitfalls told as the mistakes a reader makes, and the transferable lesson.
- Five to eight steps. ≤220 lines. If the verified evidence does not fit, cut a beat — never shorten, reflow, or elide output.

## Banned
- `Run the following command:` / `Output that appears in terminal:` boilerplate.
- Step headings that are only a noun (`Step 2: Dependencies`). Say what changes.
- A "what you learned" section that restates the issue text.
- Indonesian or mixed-language prose.

## Verify before handing over
- Every fenced `bash` command must appear in the export as a command that ran.
- Every line in a `text`/`console` fence must appear verbatim in a tool output.
- When the tooling is available: `node .opencode/skills/tutorial-from-session/scripts/verify.mjs <lesson> <session>` must report `VERDICT PASS`.
- Then read it aloud: the checker proves the text is true, never that it teaches.
