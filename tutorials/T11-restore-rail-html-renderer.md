---
ticket: T11
title: Restore rail-based HTML renderer (regression fix)
session: sessions/T11-restore-rail-html-renderer-session.html
---

# T11 — Restore the rail-based HTML export layout

The old single-column export lost the sidebar navigation that lets you jump between turns, filter by event type, and see which files changed. This ticket restores the rail layout from the original `template.html` design: a fixed left rail with outline, filters, file list, and keyboard shortcuts, plus a transcript area with client-side diff rendering, search, and keyboard navigation.

## What you'll have

A single-file HTML export (`exports/<title>-<timestamp>.html`) that opens in any browser. The left rail shows the session outline with color-coded ticks (purple=reasoning, blue=tool, green=diff, amber=terminal), filter checkboxes to hide event types, a file list with `+/-` stats, and a shortcut cheatsheet. The main area has a sticky top bar with search, diff mode toggle, and theme switch. Turns are `<article class="turn">` elements with `data-ev` attributes so the client JS can build the outline, apply filters, and enable `j`/`k` navigation.

## Before you start

- Branch `fix/T11-restore-rail-html-renderer` checked out
- Node 20+ with `bun` installed
- Run `bun test` to confirm the test suite passes

## The idea

```
┌─────────────────────────────────────────────────────────────┐
│ aside.rail (sticky, 290px)              │ main              │
│  h1  session title                      │  .top (sticky)    │
│  .meta  model, turns, actions           │   #q search       │
│  h2  Alur sesi                          │   #mode split/uni │
│  ol#outline  buttons → scroll to turn   │   #theme toggle   │
│  #filters  checkboxes → body.hide-*     │                   │
│  #files  links → diff boxes             │  .doc             │
│  .keys  j/k r d t /                     │   article.turn    │
└─────────────────────────────────────────│     .user         │
                                           │     .say markdown │
                                           │     details.think │
                                           │     section.tool  │
                                           │       pre.diffsrc │
                                           │       pre.term    │
```

Server renders semantic HTML with `data-ev` and `data-file`. Client JS parses unified diffs into interactive grids (unified or split), builds the outline from DOM, wires scrollspy, filters, search, and keyboard shortcuts. No external assets—CSS, JS, and Google Fonts are all inline.

## Step 1: Replace the CSS constant with the rail design tokens

The old CSS used `--bg`, `--fg`, `--border` etc. The rail design introduces a new token set: `--bg`, `--panel`, `--ink`, `--mute`, `--line`, `--accent`, `--think`, `--tool`, `--diffc`, `--termc`, `--add-bg`, `--add-fg`, `--del-bg`, `--del-fg`, `--code`, plus font stacks `--serif` (Newsreader) and `--mono` (JetBrains Mono). Dark mode overrides live in `:root[data-theme="dark"]` and `@media (prefers-color-scheme:dark)`.

```bash
# Edit plugins/export-session.ts — replace the entire CSS constant (lines ~644–852)
# with the rail CSS from docs/designs/template.html
```

```text
const CSS = `
/* 1. TOKENS: semua warna lewat variabel, jadi tema gelap cukup mengganti nilainya */
:root{
  --bg:#f2f4f7; --panel:#e8ecf1; --ink:#1c2430; --mute:#5d6b7c; --line:#d3dae4;
  --accent:#2f54d6; --think:#6a45e0; --tool:#4a6a8a; --diffc:#1f8a4c; --termc:#b7791f;
  --add-bg:#dcf2e3; --add-fg:#12502a; --del-bg:#fadfdf; --del-fg:#7a1b1b; --code:#e3e8ee;
  --serif:"Newsreader",Georgia,"Times New Roman",serif;
  --mono:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;
  box-sizing:border-box; padding-top:env(safe-area-inset-top,0px); padding-bottom:env(safe-area-inset-bottom,0px);
  color-scheme:light;
}
@media (prefers-color-scheme:dark){
  :root:not([data-theme="light"]){
    --bg:#0e141b; --panel:#131b24; --ink:#dbe3ee; --mute:#8696aa; --line:#233040;
    --accent:#86a2ff; --think:#a894ff; --tool:#8fb0d0; --diffc:#6fd69a; --termc:#f0b44c;
    --add-bg:#12301f; --add-fg:#8ee3a6; --del-bg:#3a1618; --del-fg:#f2a0a0; --code:#17212c; color-scheme:dark;
  }
}
:root[data-theme="dark"]{ ... }
... rest of rail CSS ...
`
```

The new CSS is now the single source of truth for styling. The `--panel` token is the rail background, `--ink` is primary text, `--mute` is secondary.

## Step 2: Replace the JS constant with the rail client runtime

The old JS only handled theme toggle and copy buttons. The new runtime does three things: parse unified diffs into interactive grids (`parseDiff` + `draw`), build the sidebar from DOM (`#outline`, `#files`, ticks from `data-ev`), and wire controls (filters, search, shortcuts, theme, mobile menu).

```bash
# Edit plugins/export-session.ts — replace the entire JS constant (lines ~854–916)
# with the rail JS from docs/designs/template.html
```

```text
const JS = `
/* 4. JS: tidak ada framework. Tiga tugas: render diff, bangun sidebar dari DOM, pasang shortcut */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let split = false;

function parseDiff(text) { ... }
function draw(box) { ... }

// transform all <pre class="diffsrc"> → <div class="diffbox"> with interactive grid
$$('.diffsrc').forEach((pre, idx) => { ... })

// build outline from turns, using data-ev for tick colors
const turns = $$('.turn');
const tickClass = { think: 't-think', tool: 't-tool', diff: 't-diff', term: 't-term' };
$('#outline').innerHTML = turns.map(t => { ... }).join('');

// build file list from diff stats
$('#files').innerHTML = Object.entries(stats).map(([f, s]) => ...).join('');

// scrollspy, filters, search, shortcuts, theme, mobile menu
...
`
```

The runtime is now self-contained in a single `<script>` tag—no external `client.js` dependency.

## Step 3: Rewrite `renderDocument` to emit the rail DOM structure

The old renderer produced `<div class="wrap">` with `<header class="chat-header">`, `<main class="chat">`, and `<details class="toolcard">`. The new renderer emits:

- `<html lang="en" data-theme-initial="auto|light|dark">`
- `<aside class="rail" id="rail">` with `h1`, `.meta`, `ol#outline`, `#filters`, `#files`, `.keys-wrap`
- `<main>` with `.top` (search, mode, theme, menu) and `.doc` containing `article.turn`
- Each turn: `.user` header + `.say.markdown` + `details.think[data-ev=think]` + `section.tool[data-ev=tool|diff|term]` with `<pre class="diffsrc" data-file="...">` or `<pre class="term">`
- Google Fonts `<link>` tags preserved in `<head>`
- Footer text in `footer.sum`

```bash
# Edit plugins/export-session.ts — rewrite renderDocument and renderConversation
# to produce article.turn with data-ev attributes and pre.diffsrc for diffs
```

```text
export async function renderDocument(conv: Conversation, opts: ExportOptions, cwd: string): Promise<string> {
  // ... build modelNote, footer, redactionBanner, fonts ...
  return `<!doctype html>
<html lang="en" data-theme-initial="${initialTheme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)}</title>
${fonts}
<style>${CSS}</style>
</head>
<body>

<aside class="rail" id="rail" aria-label="Navigasi sesi">
  <h1>${escapeHtml(meta.title)}</h1>
  <p class="meta">${localTime(meta.created)}. Model ${escapeHtml(modelNote)}, ${conv.stats.messages} turn, ${conv.stats.tools} aksi.</p>
  <h2>Alur sesi</h2>
  <ol class="ol" id="outline"></ol>
  <h2>Tampilkan</h2>
  <div class="filters" id="filters">
    <label><input type="checkbox" data-f="think" checked> <span class="ad" style="color:var(--think)">■</span> Reasoning</label>
    <label><input type="checkbox" data-f="tool" checked> <span style="color:var(--tool)">■</span> Aksi tool</label>
    <label><input type="checkbox" data-f="diff" checked> <span style="color:var(--diffc)">■</span> Perubahan file</label>
    <label><input type="checkbox" data-f="term" checked> <span style="color:var(--termc)">■</span> Terminal</label>
  </div>
  <h2>File berubah</h2>
  <ul class="files" id="files"></ul>
  <h2>Shortcut</h2>
  <div class="keys-wrap">
    <ul class="keys">
      <li>Turn berikut / sebelum <span><kbd>j</kbd> <kbd>k</kbd></span></li>
      <li>Buka semua reasoning <kbd>r</kbd></li>
      <li>Cari <kbd>/</kbd></li>
      <li>Unified / split diff <kbd>d</kbd></li>
      <li>Ganti tema <kbd>t</kbd></li>
    </ul>
  </div>
</aside>

<main>
  <div class="top">
    <button class="btn" id="menu" aria-label="Buka navigasi">Menu</button>
    <input type="search" id="q" placeholder="Cari di sesi ( / )" aria-label="Cari di sesi">
    <span id="count" class="btn" style="border:0;background:none"></span>
    <button class="btn" id="mode" aria-pressed="false">Split diff</button>
    <button class="btn" id="theme">Tema</button>
  </div>

  <div class="doc">
${body}
  </div>
</main>

<script>${JS}</script>
</body>
</html>`
}
```

The `renderConversation` helper now emits `article.turn` with `data-label` (for outline), `data-types` (space-separated event types), and `data-ev` on each tool/reasoning/terminal element.

## Step 4: Update tests to match the new rail structure

The test suite expected the old `.wrap/.turn-user/.toolcard` structure. Updated assertions check for:

- `aside.rail#rail`, `main > .top + .doc > article.turn`
- `data-ev="tool|diff|term|think"` on tool/reasoning/terminal elements
- `pre.diffsrc` for diffs (client JS transforms to `diffbox`)
- Filter checkboxes with `data-f` attributes
- Outline `ol#outline` built by client JS
- Search input `#q` and count `#count`
- Keyboard shortcuts in `.keys-wrap`

```bash
bun test plugin-tests/export-session.test.ts
```

```text
 74 pass
 0 fail
 258 expect() calls
Ran 74 tests across 1 file. [634.00ms]
```

All tests pass including the V2 native payload tests and header escaping tests.

## Step 5: Verify typecheck and run full test suite

```bash
bunx tsc --noEmit
bun test
```

```text
TypeScript: No errors found

 127 pass
 0 fail
 411 expect() calls
Ran 127 tests across 8 files. [1.54s]
```

## How it fits

The rail layout restores the original design intent from `docs/designs/template.html`. The server renders semantic HTML once; the client JS enhances it without any framework. The outline, file list, and ticks are derived from `data-ev` attributes on the transcript—so the export stays a single source of truth. Diff rendering moved to the client enables the unified/split toggle (`d` key) and sticky line numbers without bloating the HTML.

```
server: Conversation → renderDocument → semantic HTML (data-ev, data-file, diffsrc)
client: parseDiff → draw(diffbox) → outline/files from DOM → filters/search/shortcuts
```

## Pitfalls

- **Forgetting `escapeHtml` on dynamic content in the rail.** The model ID and title appear in the rail meta; they must be escaped (fixed in Step 3 with `${escapeHtml(modelNote)}`).
- **Diff not rendering in browser.** The server outputs `<pre class="diffsrc">`; the client JS must run `parseDiff` and `draw` on load. If the `<script>` tag is malformed, diffs stay as raw text.
- **Mobile rail not sliding.** The `#menu` button must toggle `.rail.open`; CSS `@media (max-width:860px)` handles the transform.
- **Theme not persisting.** The runtime reads `localStorage.getItem("export-session:theme")` on load and writes on toggle. The initial value comes from `data-theme-initial` on `<html>`.

## What you learned

Moving interactive behavior (diff rendering, outline, filters, search) to the client keeps the server-side renderer simple and the HTML semantic. The `data-*` attribute contract between server and client is the key: server writes `data-ev`, `data-file`, `diffsrc`; client reads them to build UI. This pattern scales to any transcript feature without changing the HTML structure.

## Next

Proceed to T12 — Update test fixtures and snapshots for rail renderer.