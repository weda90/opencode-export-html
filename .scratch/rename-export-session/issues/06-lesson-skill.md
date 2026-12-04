# 06: lesson-from-session skill updates

**What to build:** Update the bundled skill to use new canonical format name `'html'` and accept legacy `'export-html'` when parsing.

**Blocked by:** 03-source-files-internal

**Status:** ready-for-agent

- [ ] `.opencode/skills/lesson-from-session/SKILL.md`:
  - Table row: `export-html` → `html` (format name)
  - Any references to `export-html` as format → `html`
- [ ] `.opencode/skills/lesson-from-session/scripts/lib/session.mjs`:
  - `detectFormat()`: return `'html'` (not `'export-html'`) for this repo's HTML exports
  - Accept `'export-html'` as legacy alias when parsing existing exports
  - Comment updates: "export-html → html"
- [ ] `.opencode/skills/lesson-from-session/scripts/digest.mjs`:
  - Comment: "export-html, json and markdown" → "html, json, markdown"
- [ ] `.opencode/skills/lesson-from-session/scripts/verify.mjs`:
  - Error message: "export-html | json | markdown" → "html | json | markdown"
- [ ] Test fixture `.opencode/skills/lesson-from-session/test-fixtures/export-json.json`: keep `source: "opencode-export-html"` (historical) — parser accepts both
- [ ] Run `bun test` → skill tests pass