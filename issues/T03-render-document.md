# T03: Implement New renderDocument Using Template

**Status:** review

## Scope

Replace `renderDocument` function in `plugins/export-html.ts` (approx lines 734-1240) with new implementation based on `docs/designs/template.html`.

## Acceptance

- [ ] New `renderDocument` builds HTML from template.html string with injected data:
  - [ ] Page title, session title, model info, timestamps, token/cost stats
  - [ ] Rail outline: iterate `conv.messages`, create `<li><button>` with turn index, role, tick spans (count think/tool/diff/term per turn)
  - [ ] Filter checkboxes: think/tool/diff/term (show only if any turn has that type)
  - [ ] File list: unique files from edit/write tools — filename, additions/deletions
  - [ ] Turn content: `<div class="turn turn-{role}">` with header (role badge, timestamp) and items
  - [ ] Tool cards: reuse `renderToolCard` logic → template's `details.toolcard` structure
  - [ ] Diff rendering: reuse diff split logic — classes must match (`edit-diff`, `diff-split-container`, `diff-pane-title`, `diff-hunk`, `diff-num add/remove`, `diff-code add/remove`)
  - [ ] Search index: add `data-search` attributes or build index for client-side filter
  - [ ] Theme initialization: `data-theme-initial="dark"|"light"` or absent for auto
  - [ ] Preserve: redaction banner, copy buttons, single script tag, Google Fonts links
  - [ ] Language: decide `lang="id"` (template) vs `lang="en"` (tests) — align one way

## Notes

Core implementation task. Reuse existing helper functions: `escapeHtml`, `highlightPlainAsync`, `formatDur`, `toolToShellCommand`, `renderFileItem`, diff parsing logic.