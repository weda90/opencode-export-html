// Tests for lesson-from-session skill: all four export formats must carry write/create content
import { describe, it, expect, beforeAll } from "bun:test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import {
  detectFormat,
  parseSession,
  parseExportJson,
  parseExportMd,
  parseExportHtml,
} from "../.opencode/skills/lesson-from-session/scripts/lib/session.mjs";

const FIXTURES = join(import.meta.dir, "../.opencode/skills/lesson-from-session/test-fixtures");

describe("lesson-from-session: format detection", () => {
  it("detects export-json (this repo's JSON)", () => {
    const raw = readFileSync(join(FIXTURES, "export-json.json"), "utf8");
    expect(detectFormat(raw, "export-json.json")).toBe("export-json");
  });

  it("detects export-md", () => {
    const raw = readFileSync(join(FIXTURES, "export-md.md"), "utf8");
    expect(detectFormat(raw, "export-md.md")).toBe("export-md");
  });

  it("detects legacy HTML (details.toolcard)", () => {
    const raw = readFileSync(join(FIXTURES, "legacy-html.html"), "utf8");
    expect(detectFormat(raw, "legacy-html.html")).toBe("export-html");
  });

  it("detects current HTML (article.turn + section.tool + pre.diffsrc)", () => {
    const raw = readFileSync(join(FIXTURES, "current-html.html"), "utf8");
    expect(detectFormat(raw, "current-html.html")).toBe("export-html");
  });
});

describe("lesson-from-session: parse export-json", () => {
  it("parses turns and tools", () => {
    const raw = readFileSync(join(FIXTURES, "export-json.json"), "utf8");
    const turns = parseExportJson(raw);
    expect(turns.length).toBe(2);
    expect(turns[0].role).toBe("user");
    expect(turns[1].role).toBe("assistant");
    expect(turns[1].tools.length).toBe(1);
    const tool = turns[1].tools[0];
    expect(tool.name).toBe("write");
    expect(tool.status).toBe("completed");
  });

  it("carries content field for write tools", () => {
    const raw = readFileSync(join(FIXTURES, "export-json.json"), "utf8");
    const turns = parseExportJson(raw);
    const tool = turns[1].tools[0];
    expect(tool).toHaveProperty("content");
    expect(tool.content).toBe('export const hello = "world"\n');
  });
});

describe("lesson-from-session: parse export-md", () => {
  it("parses turns and tools with prose as string", () => {
    const raw = readFileSync(join(FIXTURES, "export-md.md"), "utf8");
    const { turns } = parseSession(raw, "export-md.md");
    expect(turns.length).toBe(2);
    expect(turns[1].tools.length).toBe(1);
    expect(typeof turns[0].prose).toBe("string");
    expect(typeof turns[1].prose).toBe("string");
  });

  it("extracts write content from first non-shell fence", () => {
    const raw = readFileSync(join(FIXTURES, "export-md.md"), "utf8");
    const { turns } = parseSession(raw, "export-md.md");
    const tool = turns[1].tools[0];
    expect(tool.name).toBe("write");
    // The content should be in the tool's input/output rows
    const contentRows = tool.input.filter((r) => r.kind === "tool-input");
    expect(contentRows.length).toBeGreaterThanOrEqual(1);
    // The content is the file body, not just the path
    expect(contentRows[0].body).toContain('export const hello = "world"');
  });
});

describe("lesson-from-session: parse legacy HTML", () => {
  it("parses tools from details.toolcard", () => {
    const raw = readFileSync(join(FIXTURES, "legacy-html.html"), "utf8");
    const { turns } = parseSession(raw, "legacy-html.html");
    expect(turns.length).toBe(2);
    expect(turns[1].tools.length).toBe(1);
    const tool = turns[1].tools[0];
    expect(tool.name).toBe("write");
  });

  it("extracts write content from diff pane", () => {
    const raw = readFileSync(join(FIXTURES, "legacy-html.html"), "utf8");
    const { turns } = parseSession(raw, "legacy-html.html");
    const tool = turns[1].tools[0];
    // Content should be extracted from the diff-split After pane
    expect(tool.content).toBe('export const hello = "world"');
  });
});

describe("lesson-from-session: parse current HTML", () => {
  it("parses tools from article.turn + section.tool", () => {
    const raw = readFileSync(join(FIXTURES, "current-html.html"), "utf8");
    const { turns } = parseSession(raw, "current-html.html");
    expect(turns.length).toBe(2);
    expect(turns[1].tools.length).toBe(1);
    const tool = turns[1].tools[0];
    expect(tool.name).toBe("write");
  });

  it("extracts write content from pre.diffsrc", () => {
    const raw = readFileSync(join(FIXTURES, "current-html.html"), "utf8");
    const { turns } = parseSession(raw, "current-html.html");
    const tool = turns[1].tools[0];
    // Content should be extracted from the diffsrc block
    expect(tool.diff).toContain('export const hello = "world"');
  });
});

describe("lesson-from-session: render write step prefers content", () => {
  // This will test the render.mjs logic once we fix it
  // The model passed to render should have tool.content populated
  it("model has content on write tool for all formats", () => {
    const formats = ["export-json.json", "export-md.md", "legacy-html.html", "current-html.html"];
    for (const f of formats) {
      const raw = readFileSync(join(FIXTURES, f), "utf8");
      const { turns } = parseSession(raw, f);
      const writeTools = turns.flatMap((t) => t.tools.filter((tl) => /^(write|create)$/i.test(tl.name)));
      expect(writeTools.length).toBe(1);
      const tool = writeTools[0];
      // After the fix, tool.content should exist and have the file body
      expect(tool).toHaveProperty("content");
      expect(tool.content).toContain('export const hello = "world"');
    }
  });
});

describe("lesson-from-session: verify catches missing write content", () => {
  const VERIFY = join(import.meta.dir, "../.opencode/skills/lesson-from-session/scripts/verify.mjs");

  const writeSession = (hasContent: boolean) => JSON.stringify({
    messages: [{
      role: "assistant",
      items: [
        { kind: "tool", tool: "bash", input: { command: 'echo hi' }, output: "hi", status: "completed" },
        { kind: "tool", tool: "write", filePath: "src/hello.ts",
          content: hasContent ? 'export const hello = "world"\n' : undefined, status: "completed" },
      ],
    }],
  });

  const lesson = `## 1 · assistant · 00:00

**Tool \`bash\`** — completed

\`\`\`bash
echo hi
\`\`\`

**Tool \`write\`** — completed

\`\`\`ts
export const hello = "world"
\`\`\`
`;

  it("fails when a write tool has no content in the export", () => {
    const dir = join(tmpdir(), "lesson-verify-" + Date.now());
    mkdirSync(dir, { recursive: true });
    const session = join(dir, "session.json");
    const lessonPath = join(dir, "lesson.md");
    writeFileSync(session, writeSession(false));
    writeFileSync(lessonPath, lesson);
    const res = spawnSync("node", [VERIFY, lessonPath, session]);
    expect(res.status).not.toBe(0);
    expect(res.stdout.toString()).toContain("has no content in the export");
  });

  it("passes when a write tool carries content in the export", () => {
    const dir = join(tmpdir(), "lesson-verify-" + Date.now());
    mkdirSync(dir, { recursive: true });
    const session = join(dir, "session.json");
    const lessonPath = join(dir, "lesson.md");
    writeFileSync(session, writeSession(true));
    writeFileSync(lessonPath, lesson);
    const res = spawnSync("node", [VERIFY, lessonPath, session]);
    expect(res.status).toBe(0);
    expect(res.stdout.toString()).toContain("VERDICT PASS");
  });
});