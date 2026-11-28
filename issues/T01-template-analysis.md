# T01: Template Analysis (Research)

**Status:** done

## Scope

Research `docs/designs/template.html` structure and document data mappings to `Conversation` object. Save findings to `docs/research/`.

## Acceptance

- [x] Create `docs/research/T01-template-analysis.md` with:
  - [x] Rail sections breakdown (title/meta, outline, filters, files, shortcuts)
  - [x] Main area structure (turn list, tool cards, diff split view)
  - [x] CSS variables for theming (light/dark/auto)
  - [x] JavaScript functionality inventory (theme, search, filter, shortcuts, diff toggle)
  - [x] Dynamic placeholder inventory (every static text that must become data-driven)
  - [x] Data mapping table: template section → Conversation field
  - [x] Self-containedness verification (CSS/JS inline, Google Fonts only external ref)
  - [x] Comparison with current `renderDocument` output (gap analysis)

## Notes

Template uses `lang="id"` — **decision: change template to `lang="en"`** for test compatibility (one-line fix).
Research output saved to `docs/research/T01-template-analysis.md`.