# Export HTML Redesign Plan

## Scope

Redesign the single-file HTML export output (`plugins/export-session.ts` → `renderDocument`) to match the design in `docs/designs/template.html`, preserving all existing functionality. Add JSON and Markdown export formats as archives.

**In scope:**
- Rail navigation: fixed sidebar with session title/meta, turn outline (with tick icons for think/tool/diff/term), filter checkboxes, file list, keyboard shortcuts legend
- Main area: turn list with user/assistant styling, collapsible tool cards, split diff view for edit/write tools
- Theming: CSS variables for light/dark/auto with `data-theme-initial`, localStorage persistence
- Client-side interactivity: search filter, type filters (think/tool/diff/term), keyboard shortcuts (j/k/r/d/t/), split diff toggle
- JSON/MD export formats: `--format` flag, canonical JSON schema, human-readable Markdown archive
- All existing features: redaction, markdown→HTML+syntax highlight, diff rendering, copy buttons, self-export filtering, single `<script>` tag, offline-friendly (Google Fonts cached)

**Out of scope:**
- Changing data loading/normalization (`loadConversation`, `markdownToHtml`, `applyRedaction`, etc.)
- Adding new dependencies
- Digest/query tool for tutorials (separate skill)
- Tutorial generator (separate skill)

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
| Page title, `<title>` | `opts.title` \|\| `conv.meta.title` |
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
| 2 | Add `--format` arg + JSON writer + raw text + status `files[]` | JSON/MD/HTML from one pass | done | T08 |
| 3 | MD writer + README + multi-file toast | Human-readable archive + docs | done | T09 |
| 4 | Full HTML port to template.html (CSS/JS/DOM) | Rail, client diff, scrollspy, shortcuts | doing | T10 |

## Status Table

| Task | Status | Notes |
|------|--------|-------|
| T01 Template analysis | **done** | Research saved to `docs/research/T01-template-analysis.md` |
| T08 Format JSON/MD | done | `--format`, raw text, schema, default reasoning ON for JSON/MD |
| T09 MD writer | done | Turn headers, fences, README, toast |
| T10 Full HTML template port | doing | Replace shell with template DOM, client diff, filters, shortcuts |

**Removed (merged into T10):** T02–T07, T11 (legacy tickets from first attempt that bolted rail onto old shell).