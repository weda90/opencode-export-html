# Export HTML Redesign Plan

## Scope

Redesign the single-file HTML export output (`plugins/export-html.ts` → `renderDocument`) to match the design in `docs/designs/template.html`, preserving all existing functionality.

**In scope:**
- Rail navigation: fixed sidebar with session title/meta, turn outline (with tick icons for think/tool/diff/term), filter checkboxes, file list, keyboard shortcuts legend
- Main area: turn list with user/assistant styling, collapsible tool cards, split diff view for edit/write tools
- Theming: CSS variables for light/dark/auto with `data-theme-initial`, localStorage persistence
- Client-side interactivity: search filter, type filters (think/tool/diff/term), keyboard shortcuts (j/k/r/d/t/), split diff toggle
- All existing features: redaction, markdown→HTML+syntax highlight, diff rendering, copy buttons, self-export filtering, single `<script>` tag, offline-friendly (Google Fonts cached)

**Out of scope:**
- Changing data loading/normalization (`loadConversation`, `markdownToHtml`, `applyRedaction`, etc.)
- Adding new dependencies
- Changing test fixtures or test assertions (tests must pass as-is)

## Interfaces

### Input (unchanged)
```typescript
function renderDocument(
  conv: Conversation,        // normalized session: meta, messages[], stats
  opts: ExportOptions,       // theme, includeReasoning, includeFiles, redact, title, open
  cwd: string                // working directory for file paths
): Promise<string>           // complete HTML document
```

### Output (new structure)
- Single HTML string matching `docs/designs/template.html` structure with injected dynamic data
- Exactly one inline `<script>` (the runtime)
- Google Fonts preconnect + stylesheet links preserved
- All CSS/JS inline, images as data URIs

### Data Mapping (template.html → Conversation)

| Template Section | Data Source |
|-----------------|-------------|
| Page title, `<title>` | `opts.title` || `conv.meta.title` |
| Session title (rail h1) | `conv.meta.title` |
| Model, directory, timestamps (rail .meta) | `conv.meta.model`, `conv.meta.directory`, `conv.meta.created/updated` |
| Token/cost stats (meta-grid) | `conv.meta.tokens`, `conv.meta.cost` |
| Turn outline (rail .ol button) | `conv.messages[]` — index, role, tick counts per type |
| Filter checkboxes | Derived: any turn has think/tool/diff/term |
| File list (rail .files a) | Unique files from edit/write tools — filename, additions/deletions |
| Turn list (main .turn) | `conv.messages[]` — role, timestamp, items[] |
| Message text | `items[kind="text"].html` |
| Reasoning blocks | `items[kind="reasoning"].html` (collapsed by default) |
| Tool cards | `items[kind="tool"]` — name, status, duration, input, output, attachments, diff |
| Diff split view (edit/write) | `tool.diff` parsed into hunks → before/after panes |
| Search index | All text content in turns/tools/diffs |

## Sequence

| Step | Task | Deliverable | Status | Ticket |
|------|------|-------------|--------|--------|
| 1 | Analyze template structure & data mappings (research) | `docs/research/T01-template-analysis.md` | **done** | T01 |
| 2 | Write failing test for new template structure | Test adds rail/ol/turn-user assertions | pending | T02 |
| 3 | Implement new `renderDocument` using template.html as base | Replaced function in `plugins/export-html.ts` | review | T03 |
| 4 | Run tests, fix assertions (theme, diff classes, copy buttons, etc.) | All existing tests pass | review | T04 |
| 5 | Adapt client-side JS (search, filter, shortcuts, theme) | Working interactivity in exported HTML | review | T05 |
| 6 | Polish edge cases (empty, responsive, offline) | No regressions | review | T06 |
| 7 | Typecheck & final test run | `bun run typecheck` ✓, `bun test` ✓ | review | T06 |
| 8 | Commit | `feat: redesign export HTML using docs/designs/template.html` | done | T07 |

## Status Table

| Task | Status | Notes |
|------|--------|-------|
| T01 Template analysis | **done** | Research saved to `docs/research/T01-template-analysis.md` |
| T02 Failing test | **done** | Tests added and passing |
| T03 New renderDocument | **review** | Core implementation complete, committed |
| T04 Test fixes | **review** | All 80 tests pass, 0 fail |
| T05 Client-side JS | **review** | Search, filters, shortcuts, theme all implemented |
| T06 Polish & verify | **review** | Mobile media query, typecheck clean |
| T07 Commit | **done** | Code + docs committed separately |