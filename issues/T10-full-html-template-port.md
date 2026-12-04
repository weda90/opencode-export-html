---
id: T10
title: Full HTML port to docs/designs/template.html (CSS/JS/DOM)
epic: html-redesign
status: done
depends: [T08, T09]
branch: feat/T10-full-html-template-port
---
# T10 — Full HTML port to docs/designs/template.html (CSS/JS/DOM)

**Goal:** Replace current `renderDocument` shell (CSS `.wrap/.turn-user/.toolcard`, server-side diff) with exact DOM from `docs/designs/template.html`: `aside.rail` with outline/filters/files/keys, `article.turn` with `.user`/`.say`/`details.think`/`section.tool`+`pre.diffsrc`/`pre.term`, client-side diff parsing + split/unified toggle, scrollspy, search filter, keyboard shortcuts, theme persistence. All existing tests updated to new markup.

**Scope:** in: complete `renderDocument` rewrite, new `CSS` + `JS` constants matching template.html, `data-ev` attributes on tool/reasoning/term elements, `data-search` index, `lang="en"` (align with tests), diff rendering moved to client JS (`parseDiff` + `draw`), outline/filters/files built from DOM by JS, single script tag, Google Fonts links preserved | out: JSON/MD writers (T08/T09), tutorial generator

**Output (runnable):**
`/export-session --format html --title "Test"` → opens HTML with rail nav, collapsible reasoning, split-diff toggle (d), search (/), theme toggle (t), j/k nav, scrollspy highlighting outline button

**Acceptance:**
- [x] DOM structure matches template.html exactly: `aside.rail#rail > h1, .meta, h2, ol#outline, #filters, #files, .keys` + `main > .top + .doc > article.turn`
- [x] Tool elements carry `data-ev="think|tool|diff|term"` for client-side filter
- [x] Diff: server outputs `<pre class="diffsrc" data-file="...">unified diff</pre>`, client `parseDiff` → `diffbox` (unified) or `diffbox.split` (two panes), `d` toggles, line numbers sticky
- [x] Outline built by JS from DOM (not server): ticks from `data-ev` counts, click → scrollIntoView, scrollspy updates `aria-current`
- [x] Filters: `body.hide-think [data-ev=think]` etc., checkboxes toggle classes
- [x] Search: `#q` input filters turns by textContent, `.dim` class hides non-matches, `#count` shows "N turn cocok"
- [x] Shortcuts: j/k next/prev turn, r toggle all reasoning, d split diff, t theme, / focus search
- [x] Theme: `data-theme-initial="auto|light|dark"` on `<html>`, `localStorage` persists `data-theme`, `#theme` button toggles
- [x] Mobile: rail slides in from left, `#menu` button toggles `.rail.open`
- [x] All 80+ existing tests pass (updated assertions for new classes/structure — **rewrite T02 assertions**)
- [x] Typecheck clean, no new dependencies
- [x] Edge cases: empty session, very long lines, huge diffs (1000+ lines) performant, `prefers-reduced-motion` no smooth scroll, self-export filtering, redaction banner
- [x] Manual browser verification: rail, search, filters, shortcuts, diff toggle, theme persist, mobile rail slide

**Tests:** `plugin-tests/export-session.test.ts` (updated), `plugin-tests/export-session-v2.test.ts`, `plugin-tests/export-session-v2-native.test.ts`

**Refs:** docs/designs/template.html, docs/research/T01-template-analysis.md

**Run log:**
- `npx bun test plugin-tests/` → 103 pass, 0 fail across 8 files (was 94 pass, 9 fail); legacy DOM assertions (`edit-diff`, `toolcard`, `diff-split-container`, `turn-user`, `t-think`) rewritten to new markup (`section.tool`, `pre.diffsrc[data-file]`, `data-ev`, `data-f`)
- `npx bun run typecheck` → clean, no errors
- Fresh HTML export from editFixture (18,916 bytes): every structural check passes — `aside.rail#rail`, `ul.ol#outline`, `div#filters[data-f]`, `article.turn`, `pre.diffsrc[data-file]`, `data-theme-initial`, single `<script>`, redact banner present
- Bug fixes (search/sidebar/topbar): `npx bun test plugin-tests/` → 108 pass, 0 fail; `tsc --noEmit` clean. Browser verified (1280×800 + 390×780): footer now inside `.doc` (was colliding with rail at x=0/290px), rail `scrollWidth===clientWidth` (no horizontal overflow), `#q` full-width 358px on mobile (no topbar overflow), `/` shortcut keeps scroll position (`focus({preventScroll:true})`, scrollY unchanged) instead of jumping to top. CSS/JS synced to `docs/designs/template.html` and installed plugin at `~/.config/opencode/plugins/export-session/`.
- Horizontal overflow fix (new): `<p class="say">` → `<div class="say markdown">` so markdown blocks (long code lines, wide tables, unbreakable tokens) finally pick up `.markdown{overflow-wrap:break-word}`, `pre{overflow-x:auto}`, `table{display:block;max-width:100%;overflow-x:auto}`, `img{max-width:100%}`, plus `main{overflow-x:clip}`. Stresstest (220-char token, 1500-char code line, 10-col wide table) verified at 1800/1280/900/600/390px: page `scrollWidth===clientWidth` everywhere; blocks scroll internally. 111 pass / 0 fail, typecheck clean. Template + installed plugin synced.
- Outline titles + rail scroll: `plugins/assets/client.js` outline now derives turn title from the first `<p>` inside `.say.markdown` / `.user .markdown` (fallback heading → `data-label`), truncated at 72 chars with `-webkit-line-clamp:2`, prefixed `Kamu · ` for user turns — no more generic "You"/"Assistant". Rail is now `display:flex;flex-direction:column;overflow:hidden`: `.ol` (outline) and `.files` each scroll internally; `.keys-wrap` pinned to rail bottom so shortcut stays visible however many files. `@media (max-height:520px){.rail{overflow:auto}}` fallback for very short screens. Synced to `docs/designs/template.html` (CSS + markup + client JS equivalent).
- Tests: `npx bun test plugin-tests/` → **113 pass / 0 fail** across 8 files (407 assertions); `tsc --noEmit` clean. Browser verified: 1280×800 outline shows real titles (`Kamu · Add login to the API.`, `Build succeeded.`) with shortcut visible; 390×800 shortcut visible, `scrollWidth===clientWidth`.
- Sidebar balance (this change): `.ol` outline `max-height` **44vh → 28vh** (lebih pendek agar shortcut tidak terpotong); `.files` daftar berubah `min-height` **5rem → 7rem** (lebih lebar). Verified 1280×520: `keysBottom ≤ innerHeight` (shortcut terlihat), `olMaxH ≈ 266px` (=28vh), `filesMinH ≈ 112px` (=7rem), `scrollWidth===clientWidth`. Template + installed plugin synced.

**Notes/Risks:**
- Large rewrite — keep `loadConversation` + helpers unchanged
- Diff parsing must handle all git diff variants (hunk headers, context, add/remove)
- Server only emits raw diff text; all split/unified logic in JS
- Tests currently assert `.turn-user`, `edit-diff`, `toolcard` — these change to new classes
- `lang="en"` on `<html>` (tests expect it), template uses `lang="id"` — align to `en`
- This ticket absorbs T04/T05/T06/T11 acceptance criteria; no separate polish ticket needed