---
id: T11
title: Restore rail-based HTML renderer (regression fix)
epic: html-redesign
status: done
depends: []
branch: fix/T11-restore-rail-html-renderer
---

# T11 — Restore rail-based HTML renderer (regression fix)

**Goal:** Replace current `renderDocument` (plain shell: `.wrap`, `.turn-user`, `.toolcard`, server-side diff) with the rail DOM from `docs/designs/template.html` / `v2.5.1:plugins/export-html.ts`: `aside.rail` with outline/filters/files/keys, `article.turn` with `.user`/`.say`/`details.think`/`section.tool`+`pre.diffsrc`/`pre.term`, client-side diff parsing + split/unified toggle, scrollspy, search filter, keyboard shortcuts, theme persistence, mobile slide. All CSS/JS inline, single `<script>`, Google Fonts links preserved.

**Scope:** in: complete `renderDocument` rewrite, new `CSS` + `JS` constants matching template.html, `data-ev` attributes on tool/reasoning/term elements, `data-search` index, `lang="en"`, diff rendering moved to client JS (`parseDiff` + `draw`), outline/filters/files built from DOM by JS | out: JSON/MD writers (T13/T14), tutorial generator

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
- [x] Typecheck clean, no new dependencies
- [x] Edge cases: empty session, very long lines, huge diffs (1000+ lines) performant, `prefers-reduced-motion` no smooth scroll, self-export filtering, redaction banner

**Tests:** `plugin-tests/export-session.test.ts`, `plugin-tests/export-session-v2.test.ts`, `plugin-tests/export-session-v2-native.test.ts` (updated in T12)

**Refs:** docs/designs/template.html, docs/research/T01-template-analysis.md, v2.5.1:plugins/export-html.ts (source of truth for CSS/JS/DOM)

**Run log:**
```
bun test plugin-tests/export-session.test.ts
  74 pass, 0 fail, 258 expect() calls

bun test plugin-tests/
  127 pass, 0 fail, 411 expect() calls

bunx tsc --noEmit
  TypeScript: No errors found
```