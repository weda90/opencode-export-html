---
id: T10
title: Full HTML port to docs/designs/template.html (CSS/JS/DOM)
epic: html-redesign
status: todo
depends: [T08, T09]
branch: feat/T10-full-html-template-port
---
# T10 — Full HTML port to docs/designs/template.html (CSS/JS/DOM)

**Goal:** Replace current `renderDocument` shell (CSS `.wrap/.turn-user/.toolcard`, server-side diff) with exact DOM from `docs/designs/template.html`: `aside.rail` with outline/filters/files/keys, `article.turn` with `.user`/`.say`/`details.think`/`section.tool`+`pre.diffsrc`/`pre.term`, client-side diff parsing + split/unified toggle, scrollspy, search filter, keyboard shortcuts, theme persistence. All existing tests updated to new markup.

**Scope:** in: complete `renderDocument` rewrite, new `CSS` + `JS` constants matching template.html, `data-ev` attributes on tool/reasoning/term elements, `data-search` index, `lang="en"` (align with tests), diff rendering moved to client JS (`parseDiff` + `draw`), outline/filters/files built from DOM by JS, single script tag, Google Fonts links preserved | out: JSON/MD writers (T08/T09), tutorial generator

**Output (runnable):**
`/export-session --format html --title "Test"` → opens HTML with rail nav, collapsible reasoning, split-diff toggle (d), search (/), theme toggle (t), j/k nav, scrollspy highlighting outline button

**Acceptance:**
- [ ] DOM structure matches template.html exactly: `aside.rail#rail > h1, .meta, h2, ol#outline, #filters, #files, .keys` + `main > .top + .doc > article.turn`
- [ ] Tool elements carry `data-ev="think|tool|diff|term"` for client-side filter
- [ ] Diff: server outputs `<pre class="diffsrc" data-file="...">unified diff</pre>`, client `parseDiff` → `diffbox` (unified) or `diffbox.split` (two panes), `d` toggles, line numbers sticky
- [ ] Outline built by JS from DOM (not server): ticks from `data-ev` counts, click → scrollIntoView, scrollspy updates `aria-current`
- [ ] Filters: `body.hide-think [data-ev=think]` etc., checkboxes toggle classes
- [ ] Search: `#q` input filters turns by textContent, `.dim` class hides non-matches, `#count` shows "N turn cocok"
- [ ] Shortcuts: j/k next/prev turn, r toggle all reasoning, d split diff, t theme, / focus search
- [ ] Theme: `data-theme-initial="auto|light|dark"` on `<html>`, `localStorage` persists `data-theme`, `#theme` button toggles
- [ ] Mobile: rail slides in from left, `#menu` button toggles `.rail.open`
- [ ] All 80+ existing tests pass (updated assertions for new classes/structure — **rewrite T02 assertions**)
- [ ] Typecheck clean, no new dependencies
- [ ] Edge cases: empty session, very long lines, huge diffs (1000+ lines) performant, `prefers-reduced-motion` no smooth scroll, self-export filtering, redaction banner
- [ ] Manual browser verification: rail, search, filters, shortcuts, diff toggle, theme persist, mobile rail slide

**Tests:** `plugin-tests/export-html.test.ts` (updated), `plugin-tests/export-html-v2.test.ts`, `plugin-tests/export-session.test.ts`

**Refs:** docs/designs/template.html, docs/research/T01-template-analysis.md

**Run log:** (agent fills, ≤10 lines: command + actual human-interpretable output sample)

**Notes/Risks:**
- Large rewrite — keep `loadConversation` + helpers unchanged
- Diff parsing must handle all git diff variants (hunk headers, context, add/remove)
- Server only emits raw diff text; all split/unified logic in JS
- Tests currently assert `.turn-user`, `edit-diff`, `toolcard` — these change to new classes
- `lang="en"` on `<html>` (tests expect it), template uses `lang="id"` — align to `en`
- This ticket absorbs T04/T05/T06/T11 acceptance criteria; no separate polish ticket needed