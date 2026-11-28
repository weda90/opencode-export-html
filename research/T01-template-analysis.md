# Template Analysis Research — `docs/designs/template.html`

**Date:** 2026-11-28
**Source:** `docs/designs/template.html` (404 lines)
**Target:** `plugins/export-html.ts` → `renderDocument` function

---

## 1. High-Level Structure

```html
<!DOCTYPE html>
<html lang="id">                    <!-- Note: lang="id" vs tests expect "en" -->
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Session export: ...</title>  <!-- Dynamic: session title -->
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400;6..72,600&family=JetBrains+Mono:wght@400;600&display=swap">
  <style>...CSS variables + all styles...</style>
</head>
<body data-theme-initial="auto">    <!-- Dynamic: "auto" | "light" | "dark" -->
  <nav class="rail">...</nav>        <!-- Fixed sidebar -->
  <main>...</main>                   <!-- Turn content -->
  <script>...inline runtime...</script>
</body>
</html>
```

**Self-containedness:** ✅ All CSS/JS inline. Only external refs: Google Fonts (preconnect + stylesheet) — acceptable for "offline-friendly" (fonts cache on first load).

---

## 2. CSS Variables (Theming)

### Light (default)
```css
:root {
  --bg:#f2f4f7; --panel:#e8ecf1; --ink:#1c2430; --mute:#5d6b7c; --line:#d3dae4;
  --accent:#2f54d6; --think:#6a45e0; --tool:#4a6a8a; --diffc:#1f8a4c; --termc:#b7791f;
  --add-bg:#dcf2e3; --add-fg:#12502a; --del-bg:#fadfdf; --del-fg:#7a1b1b; --code:#e3e8ee;
  --serif:"Newsreader",Georgia,"Times New Roman",serif;
  --mono:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;
  color-scheme:light;
}
```

### Dark (via `@media (prefers-color-scheme:dark)` or `[data-theme="dark"]`)
```css
--bg:#0e141b; --panel:#131b24; --ink:#dbe3ee; --mute:#8696aa; --line:#233040;
--accent:#86a2ff; --think:#a894ff; --tool:#8fb0d0; --diffc:#6fd69a; --termc:#f0b44c;
--add-bg:#12301f; --add-fg:#8ee3a6; --del-bg:#3a1618; --del-fg:#f2a0a0; --code:#17212c;
color-scheme:dark;
```

**Implementation note:** Template uses `body[data-theme-initial="auto|light|dark"]` + JS toggles `document.documentElement.dataset.theme`. Current `renderDocument` uses `data-theme-initial` on `<html>` — must align.

---

## 3. Rail (Sidebar) — `<nav class="rail">`

### 3.1 Title & Meta
```html
<h1>Session export</h1>
<p class="meta">retry di http client</p>           <!-- Dynamic: session title -->
```
**Data source:** `conv.meta.title`

### 3.2 Outline (Turn List) — `<ol class="ol">`
```html
<li>
  <button aria-current="true">                      <!-- Dynamic: turn index, role -->
    <span class="turn-num">1</span>
    <span class="turn-role">user</span>
    <span class="ticks">
      <i class="t-think"></i>  <!-- think count -->
      <i class="t-tool"></i>   <!-- tool count -->
      <i class="t-diff"></i>   <!-- diff count -->
      <i class="t-term"></i>   <!-- term count -->
    </span>
  </button>
</li>
```
**Data source:** `conv.messages[]` — iterate, count item kinds per turn:
- `think` = items with `kind="reasoning"`
- `tool` = items with `kind="tool"`
- `diff` = tools with `tool="edit"|"write"` (have diff)
- `term` = tools with shell commands (`grep`, `glob`, `bash`)

### 3.3 Filters — `<div class="filters">`
```html
<label><input type="checkbox" checked data-filter="think"> Think</label>
<label><input type="checkbox" checked data-filter="tool"> Tool</label>
<label><input type="checkbox" checked data-filter="diff"> Diff</label>
<label><input type="checkbox" checked data-filter="term"> Term</label>
```
**Logic:** Show only if any turn has that type. Client-side JS filters turns by `data-types` attribute.

### 3.4 Files — `<div class="files">`
```html
<a href="#file-1" class="n">TrackingController.php <span class="ad">+9</span><span class="dl">-8</span></a>
```
**Data source:** Unique files from `edit`/`write` tools. Extract `filePath`, `additions`, `deletions`.

### 3.5 Shortcuts — `<div class="shortcuts">`
```html
<kbd>j</kbd><kbd>k</kbd> navigate  <kbd>r</kbd> reasoning  <kbd>d</kbd> diff  <kbd>t</kbd> theme  <kbd>/</kbd> search
```
Static — no data injection needed.

---

## 4. Main Area — `<main>`

### 4.1 Turn Container
```html
<div class="turn turn-user">           <!-- or turn-assistant -->
  <header>
    <span class="turn-badge">user</span>  <!-- role badge -->
    <time class="turn-time">14:32</time>   <!-- Dynamic: message timestamp -->
  </header>
  <div class="turn-content">
    <!-- Message HTML, reasoning, tool cards -->
  </div>
</div>
```
**Data source:** `conv.messages[]` — each message → one `.turn` div.

### 4.2 Message Content
- **Text:** `items[kind="text"].html` → rendered directly
- **Reasoning:** `items[kind="reasoning"].html` → wrapped in `<details class="think"><summary>Reasoning</summary>...</details>` (collapsed by default)
- **Tools:** `items[kind="tool"]` → `<details class="toolcard">...</details>`

### 4.3 Tool Card Structure
```html
<details class="toolcard">
  <summary>
    <span class="tool-arrow">▸</span>
    <span class="tool-name">edit</span>
    <span class="tool-cmd">TrackingController.php</span>
    <span class="tool-meta">1.2s · <span class="tool-status completed">completed</span></span>
  </summary>
  <div class="tool-body">
    <!-- Diff or input/output -->
  </div>
</details>
```

### 4.4 Diff Split View (edit/write)
```html
<div class="edit-diff">
  <div class="edit-diff-header">
    <span class="edit-icon">✎</span>
    <span class="edit-tool">edit</span>
    <span class="edit-file">TrackingController.php</span>
  </div>
  <div class="diff-split-container">
    <div class="diff-pane">
      <div class="diff-pane-title">Before</div>
      <div class="diff-hunk">
        <div class="diff-num remove">895</div>
        <div class="diff-code remove">-  data-jf="${value.jf_no}"</div>
      </div>
    </div>
    <div class="diff-pane">
      <div class="diff-pane-title">After</div>
      <div class="diff-hunk">
        <div class="diff-num add">895</div>
        <div class="diff-code add">+  data-bs-target="#sendDocumentModal"</div>
      </div>
    </div>
  </div>
</div>
```
**Key classes tests check:** `edit-diff`, `diff-split-container`, `diff-pane-title`, `diff-hunk`, `diff-num remove/add`, `diff-code remove/add`

**Current implementation:** `renderDocument` lines 1240-1293 already builds similar split diff — must adapt to match these exact class names.

---

## 5. JavaScript Runtime (Inline `<script>`)

### 5.1 Helpers
```js
const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
```

### 5.2 Theme Toggle
```js
function toggleTheme() { ... }  // cycles auto → light → dark
// Reads/writes localStorage.theme
// Updates document.documentElement.dataset.theme
// Initial: body[data-theme-initial] respected
```

### 5.3 Search Filter
```js
$('#q').addEventListener('input', e => {
  const q = e.target.value.toLowerCase();
  $$('.turn').forEach(t => {
    t.hidden = !t.textContent.toLowerCase().includes(q);
  });
});
```
**Requirement:** All searchable text must be in `.turn` textContent (or add `data-search` attributes).

### 5.4 Type Filters
```js
$$('.filters input').forEach(cb => cb.addEventListener('change', () => {
  const types = $$('.filters input:checked').map(cb => cb.dataset.filter);
  $$('.turn').forEach(t => {
    const tTypes = (t.dataset.types || '').split(' ');
    t.hidden = !types.some(type => tTypes.includes(type));
  });
}));
```
**Requirement:** Each `.turn` must have `data-types="think tool diff term"` (space-separated) based on its content.

### 5.5 Keyboard Shortcuts
| Key | Action |
|-----|--------|
| `j` | Next turn (scroll into view) |
| `k` | Previous turn |
| `r` | Toggle all reasoning `<details.think>` open/closed |
| `d` | Toggle split diff view (`.edit-diff` → toggle `.diff-split-container` layout) |
| `t` | Toggle theme |
| `/` | Focus search input (`#q`) |

**Implementation notes:**
- Turn navigation: `turns.findIndex(t => t.getBoundingClientRect().bottom > 120)` — works with new turn heights
- Diff split toggle: template doesn't show implementation — need to add CSS/JS for split↔unified toggle

### 5.6 Copy Buttons
```js
$$('.copy-btn').forEach(btn => btn.addEventListener('click', () => {
  navigator.clipboard.writeText($(btn.dataset.target).textContent);
}));
```
**Requirement:** Each output `<pre class="output" id="...">` has matching `button.copy-btn[data-target="..."]`.

---

## 6. Dynamic Placeholder Inventory

| Template Location | Static Text | Dynamic Source |
|-------------------|-------------|----------------|
| `<title>` | "Session export: retry di http client" | `opts.title` \|\| `conv.meta.title` |
| `<h1>` (rail) | "Session export" | `conv.meta.title` |
| `.meta` (rail) | "retry di http client" | `conv.meta.title` (or subtitle) |
| `.turn-num` | "1" | Turn index (1-based) |
| `.turn-role` | "user" | `message.role` |
| `.ticks i` classes | Fixed 4 icons | Count per turn: think/tool/diff/term |
| `.filters` checkboxes | All 4 shown | Only show if any turn has that type |
| `.files a` | Filename + stats | From edit/write tools: `filePath`, `additions`, `deletions` |
| `.turn-badge` | "user"/"assistant" | `message.role` |
| `.turn-time` | "14:32" | `message.created` formatted |
| Message HTML | — | `items[kind="text"].html` |
| Reasoning HTML | — | `items[kind="reasoning"].html` |
| Tool name | "edit" | `tool.tool` |
| Tool cmd | "TrackingController.php" | `tool.filePath` or `tool.title` or first line of input |
| Tool duration | "1.2s" | `formatDur(tool.end - tool.start)` |
| Tool status | "completed" | `tool.status` |
| Diff hunks | — | Parsed from `tool.diff` |
| Redaction banner | "N values hidden" | `conv.stats.redactions > 0` |
| Meta grid (dl.meta-grid) | Model, dir, tokens, cost | `conv.meta.model`, `conv.meta.directory`, `conv.meta.tokens`, `conv.meta.cost` |
| Generated timestamp | "Generated ..." | `new Date().toLocaleString()` |

---

## 7. Gap Analysis: Current `renderDocument` vs Template

| Feature | Current Implementation | Template Design | Action |
|---------|----------------------|-----------------|--------|
| Rail navigation | ❌ None | ✅ Full sidebar | Add rail HTML generation |
| Turn outline with ticks | ❌ None | ✅ `<ol class="ol">` with ticks | Generate from `conv.messages` |
| Filter checkboxes | ❌ None | ✅ Think/Tool/Diff/Term | Add filter UI + `data-types` on turns |
| File list in rail | ❌ None | ✅ Links with +N/-N | Extract from edit/write tools |
| Turn structure | `<div class="message">` | `<div class="turn turn-{role}">` | Rename class, add header/badge/time |
| Tool card | `<details class="tool">` | `<details class="toolcard">` | Rename class, adapt structure |
| Diff split view | Custom classes | `edit-diff`, `diff-split-container`, `diff-pane-title`, `diff-hunk`, `diff-num add/remove`, `diff-code add/remove` | **Must match exactly** for tests |
| Search | ❌ None | ✅ `#q` input + filter | Add search input, ensure textContent searchable |
| Keyboard shortcuts | ❌ None | ✅ j/k/r/d/t/ | Add JS handlers |
| Theme toggle | Button in header | Button in rail + `data-theme-initial` | Move button, align attribute |
| Language | `lang="en"` | `lang="id"` | Decide: change template or test |
| Meta grid | `<dl class="meta-grid">` | Same | Keep, inject data |
| Redaction banner | ✅ Exists | Same | Keep |
| Copy buttons | ✅ Exist | Same | Keep, ensure IDs match |
| Single script tag | ✅ | ✅ | Keep |

---

## 8. Data Mapping Summary

```typescript
// Conversation → Template injection points
interface TemplateData {
  // Page meta
  pageTitle: string;                    // <title>
  sessionTitle: string;                 // rail h1, .meta
  themeInitial: "auto" | "light" | "dark";  // body[data-theme-initial]
  
  // Meta grid
  model: string;                        // e.g. "gpt-4o-mini (openai)"
  directory: string;                    // conv.meta.directory
  tokens: { input: number; output: number; reasoning: number };
  cost: number;
  generatedAt: string;                  // formatted timestamp
  
  // Rail outline
  turns: TurnOutlineItem[];
  
  // Rail files
  files: FileOutlineItem[];
  
  // Main turns
  turnContents: TurnContentItem[];
}

interface TurnOutlineItem {
  index: number;                        // 1-based
  role: "user" | "assistant";
  ticks: { think: number; tool: number; diff: number; term: number };
  types: string[];                      // e.g. ["think", "tool"] for data-types
}

interface FileOutlineItem {
  id: string;                           // for href="#file-1"
  filename: string;
  additions: number;
  deletions: number;
}

interface TurnContentItem {
  role: "user" | "assistant";
  timestamp: string;                    // formatted time
  types: string[];                      // for data-types attribute
  html: string;                         // complete turn HTML (message + reasoning + tools)
}
```

---

## 9. Implementation Strategy

1. **Keep template.html as a string constant** in `renderDocument` (or load from file)
2. **Replace placeholders** using template literal interpolation or simple replace
3. **Generate rail HTML** by iterating `conv.messages` and tools
4. **Generate turn HTML** by reusing existing rendering logic but wrapping in new structure
5. **Adapt diff rendering** to output exact class names tests expect
6. **Ensure `data-types` on each turn** for filter JS
7. **Keep existing helpers** (`escapeHtml`, `highlightPlainAsync`, `formatDur`, diff parser)
8. **Test incrementally** — run test suite after each major section

---

## 10. Open Decisions

1. **Language attribute:** Template uses `lang="id"`, tests expect `lang="en"`. 
   - Option A: Change template to `lang="en"` (simpler, tests pass)
   - Option B: Update test to accept `lang="id"` (preserves design intent)
   - **Recommendation:** Option A — change template, it's a one-line fix

2. **Theme initial attribute location:** Template uses `<body data-theme-initial="...">`, current code uses `<html data-theme-initial="...">`.
   - **Recommendation:** Follow template — put on `<body>`

3. **Diff split toggle (key `d`):** Template JS doesn't show implementation.
   - Need to add CSS for split/unified modes and JS to toggle
   - Can reuse current diff rendering, just add toggle class

4. **Search index:** Template uses `textContent` on `.turn`. 
   - Ensure all tool input/output/diff text is inside `.turn` (it will be)
   - No extra `data-search` needed

---

## 11. Files to Modify

- `plugins/export-html.ts` — `renderDocument` function (major rewrite)
- `plugin-tests/export-html.test.ts` — possibly add structural tests, or update `lang` expectation
- No other files expected