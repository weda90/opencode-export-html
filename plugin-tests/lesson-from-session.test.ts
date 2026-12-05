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
    expect(detectFormat(raw, "legacy-html.html")).toBe("html");
  });

  it("detects current HTML (article.turn + section.tool + pre.diffsrc)", () => {
    const raw = readFileSync(join(FIXTURES, "current-html.html"), "utf8");
    expect(detectFormat(raw, "current-html.html")).toBe("html");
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

  it("parses tool input from pre.tool-input", () => {
    const raw = [
      '<!doctype html><html><body><article class="turn">',
      '<section class="tool"><header><b>shell</b><code>bash</code><span class="st ok">diterapkan</span></header>',
      '<pre class="tool-input">npx bun test plugin-tests/</pre>',
      '<pre class="term">148 pass</pre></section></article></body></html>',
    ].join("");
    const { turns } = parseSession(raw, "inline.html");
    const tool = turns[0].tools[0];
    expect(tool.name).toBe("shell");
    expect(tool.status).toBe("completed");
    expect(tool.input[0].body).toBe("npx bun test plugin-tests/");
    expect(tool.output[0].body).toContain("148 pass");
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

describe("lesson-from-session: turn range (--from/--to) and chunking (--parts)", () => {
  const VERIFY = join(import.meta.dir, "../.opencode/skills/lesson-from-session/scripts/verify.mjs");
  const TUTORIAL = join(import.meta.dir, "../.opencode/skills/lesson-from-session/scripts/tutorial.sh");

  const turn = (n: number) => ({
    role: "assistant",
    items: [{ kind: "tool", tool: "bash", input: { command: `cmd${n}` }, output: `out${n}`, status: "completed" }],
  });
  const sessionN = (n: number) => JSON.stringify({ messages: Array.from({ length: n }, (_, i) => turn(i + 1)) });

  const writeLesson = (dir: string, head: string, steps: Array<{ cmd: string; out: string }>, dangling = false) => {
    const session = join(dir, "session.json");
    const lessonPath = join(dir, "lesson.md");
    const body = steps.map((s, i) =>
      `## Step ${i + 1}: Run command\n\n\`\`\`bash\n${s.cmd}\n\`\`\`\n\n\`\`\`text\n${s.out}\n\`\`\`\n`,
    ).join("\n");
    const fence = dangling ? "\n\`\`\`bash\nunclosed\n" : "";
    writeFileSync(lessonPath, `Steps in this manual: ${steps.length}\n\n## Steps\n\n${body}${fence}`);
    return { session, lessonPath };
  };

  it("verify --from/--to scopes command checking to that range", () => {
    const dir = join(tmpdir(), "lesson-range-" + Date.now()); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "session.json"), sessionN(6));
    const { lessonPath } = writeLesson(dir, "", [{ cmd: "cmd3", out: "out3" }, { cmd: "cmd4", out: "out4" }, { cmd: "cmd5", out: "out5" }]);
    const res = spawnSync("node", [VERIFY, lessonPath, join(dir, "session.json"), "--from", "T3", "--to", "T5"]);
    expect(res.status).toBe(0);
    expect(res.stdout.toString()).toContain("VERDICT PASS");
    expect(res.stdout.toString()).toContain("range T3-T5");
  });

  it("verify reports step-count mismatch between header and body", () => {
    const dir = join(tmpdir(), "lesson-count-" + Date.now()); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "session.json"), sessionN(6));
    // body has 3 steps but header claims 6
    const { lessonPath } = writeLesson(dir, "", [{ cmd: "cmd1", out: "out1" }, { cmd: "cmd2", out: "out2" }, { cmd: "cmd3", out: "out3" }]);
    const raw = readFileSync(lessonPath, "utf8").replace("Steps in this manual: 3", "Steps in this manual: 6");
    writeFileSync(lessonPath, raw);
    const res = spawnSync("node", [VERIFY, lessonPath, join(dir, "session.json")]);
    expect(res.status).toBe(1);
    expect(res.stdout.toString()).toContain("header claims 6 steps but file has 3");
    expect(res.stdout.toString()).toContain("VERDICT FAIL");
  });

  it("verify reports a dangling (unclosed) fence at EOF", () => {
    const dir = join(tmpdir(), "lesson-dangle-" + Date.now()); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "session.json"), sessionN(3));
    const { lessonPath } = writeLesson(dir, "", [{ cmd: "cmd1", out: "out1" }], true);
    const res = spawnSync("node", [VERIFY, lessonPath, join(dir, "session.json")]);
    expect(res.status).toBe(1);
    expect(res.stdout.toString()).toContain("never closed");
    expect(res.stdout.toString()).toContain("VERDICT FAIL");
  });

  it("tutorial.sh --parts N writes an index plus one verified file per part", () => {
    const dir = join(tmpdir(), "lesson-parts-" + Date.now()); mkdirSync(dir, { recursive: true });
    const session = join(dir, "session.json");
    writeFileSync(session, sessionN(9));
    const out = join(dir, "out.md");
    const title = "Lesson Parts";
    const res = spawnSync("bash", [TUTORIAL, "--parts", "3", session, out, title]);
    expect(res.status).toBe(0);
    expect(res.stdout.toString().match(/VERDICT PASS/g)).toHaveLength(3);
    expect(res.stdout.toString()).toContain("== OK: " + out + " (index over 3 parts)");
    const parts = ["out-01.md", "out-02.md", "out-03.md"];
    for (const p of parts) {
      expect(readFileSync(join(dir, p), "utf8").length).toBeGreaterThan(0);
    }
    const index = readFileSync(out, "utf8");
    expect(index).toContain("parts: 3");
    expect(index).toContain("out-01.md");
  });

  it("tutorial.sh --parts N with title containing colon produces valid YAML front matter", () => {
    const dir = join(tmpdir(), "lesson-colon-" + Date.now()); mkdirSync(dir, { recursive: true });
    const session = join(dir, "session.json");
    writeFileSync(session, sessionN(6));
    const out = join(dir, "out.md");
    const title = "T05: Device Pairing Flow";
    const res = spawnSync("bash", [TUTORIAL, "--parts", "2", session, out, title]);
    expect(res.status).toBe(0);
    expect(res.stdout.toString().match(/VERDICT PASS/g)).toHaveLength(2);
    const parts = ["out-01.md", "out-02.md"];
    for (const p of parts) {
      const content = readFileSync(join(dir, p), "utf8");
      // Title must be quoted in YAML front matter
      expect(content).toContain('title: "T05: Device Pairing Flow"');
    }
    const index = readFileSync(out, "utf8");
    expect(index).toContain('title: "T05: Device Pairing Flow"');
  });

  it("render.mjs with title containing colon produces valid YAML front matter", () => {
    const dir = join(tmpdir(), "render-colon-" + Date.now()); mkdirSync(dir, { recursive: true });
    const model = join(dir, "model.json");
    writeFileSync(model, JSON.stringify({
      source: "session.json",
      turns: [
        {
          role: "assistant",
          prose: "",
          tools: [
            {
              name: "bash",
              summary: "cmd1",
              status: "completed",
              tier: "summary",
              filePath: "",
              diff: "",
              additions: null,
              deletions: null,
              title: "",
              input: [{ body: "cmd1" }],
              output: [{ body: "out1" }],
              content: ""
            }
          ]
        }
      ]
    }));
    const out = join(dir, "lesson.md");
    const title = "T04: Driver and Truck CRUD (Admin API)";
    const RENDER = join(import.meta.dir, "../.opencode/skills/lesson-from-session/scripts/render.mjs");
    const res = spawnSync("node", [RENDER, model, out, title]);
    expect(res.status).toBe(0);
    const content = readFileSync(out, "utf8");
    expect(content).toContain('title: "T04: Driver and Truck CRUD (Admin API)"');
  });
});