import { describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import * as path from "node:path"
import type { Conversation } from "../plugins/export-session.ts"
import {
  exportCurrentSessionV2,
  loadConversation,
  renderMarkdown,
} from "../plugins/export-session.ts"

const SECRET = `sk-${"a".repeat(30)}`

function session(overrides: Record<string, unknown> = {}) {
  return {
    id: "ses_md",
    title: "Markdown Test",
    model: JSON.stringify({ id: "model-x", providerID: "prov" }),
    directory: "/tmp/proj",
    time: { created: 1700000000000, updated: 1700000010000 },
    tokens: { input: 1234, output: 567, reasoning: 5 },
    cost: 0.0012,
    ...overrides,
  }
}

async function richConversation(): Promise<Conversation> {
  return loadConversation(
    session(),
    [
      {
        info: { role: "user", time: { created: 1700000000000 } },
        parts: [{ type: "text", text: "Hello world" }],
      },
      {
        info: { role: "assistant", providerID: "prov", modelID: "model-x", time: { created: 1700000005000 } },
        parts: [
          { type: "reasoning", text: "I need to greet the user." },
          {
            type: "tool",
            tool: "edit",
            state: {
              status: "completed",
              input: { path: "file.ts", oldString: "old", newString: "new" },
              output: "Applied edit",
              metadata: {
                diff: "--- a/file.ts\n+++ b/file.ts\n@@ -1,3 +1,4 @@\n+import foo from 'bar'",
                filediff: { additions: 1, deletions: 0 },
              },
              time: { start: 1000, end: 1123 },
            },
          },
          { type: "text", text: "Hi there!" },
        ],
      },
    ],
    { redact: true, includeReasoning: true },
  )
}

describe("renderMarkdown", () => {
  test("writes title, meta, turn headers, reasoning, tool fence and file list", async () => {
    const md = renderMarkdown(await richConversation(), {}, "/tmp/proj/exports/Markdown Test-1.md")

    expect(md.startsWith("# Markdown Test\n")).toBe(true)
    expect(md).toContain("**Model:** prov/model-x  **Directory:** /tmp/proj")
    expect(md).toContain("**Created:** 2023-11-14T22:13:20.000Z  **Updated:** 2023-11-14T22:13:30.000Z")
    expect(md).toContain("**Tokens:** 1,234 in · 567 out  **Cost:** $0.0012")

    expect(md).toContain("## 1 · user · 22:13:20")
    expect(md).toContain("\nHello world\n")
    expect(md).toContain("## 2 · assistant · 22:13:25")
    expect(md).toContain("> **Reasoning**\n> I need to greet the user.")
    expect(md).toContain("Hi there!")

    expect(md).toContain("### Tool: edit (ok, 123ms)")
    expect(md).toContain("```diff\n--- a/file.ts\n+++ b/file.ts\n@@ -1,3 +1,4 @@\n+import foo from 'bar'\n```")

    expect(md).toContain("## Files changed\n- `file.ts` (+1 −0)")
    expect(md).toContain("> Exported by opencode-export-session — open `Markdown Test-1.html` for interactive view")
  })

  test("omits reasoning with includeReasoning false", async () => {
    const md = renderMarkdown(await richConversation(), { includeReasoning: false })

    expect(md).not.toContain("> **Reasoning**")
    expect(md).not.toContain("I need to greet the user.")
    expect(md).toContain("### Tool: edit")
  })

  test("non-edit tools use a json fence and a stable duration slot", async () => {
    const conv = await loadConversation(
      session(),
      [
        {
          info: { role: "assistant", time: { created: 1700000000000 } },
          parts: [
            {
              type: "tool",
              tool: "read",
              state: {
                status: "completed",
                input: { path: "src/a.ts" },
                output: "file content",
              },
            },
          ],
        },
      ],
      { redact: true, includeReasoning: true },
    )

    const md = renderMarkdown(conv)
    expect(md).toContain("### Tool: read (ok, 0ms)")
    expect(md).toContain("```json")
    expect(md).toContain('"input": {\n    "path": "src/a.ts"\n  }')
    expect(md).toContain('"output": "file content"')
  })

  test("escapes Markdown punctuation in the title", async () => {
    const conv = await richConversation()
    conv.meta.title = "Plain *stars* `tick`"

    expect(renderMarkdown(conv)).toContain("# Plain \\*stars\\* \\`tick\\`")
  })

  test("includeFiles controls embedded image data URIs", async () => {
    const conv = await loadConversation(
      session(),
      [
        {
          info: { role: "user", time: { created: 1700000000000 } },
          parts: [{ type: "file", mime: "image/png", filename: "shot.png", dataUri: "data:image/png;base64,aGVsbG8=" }],
        },
      ],
      { redact: true, includeReasoning: true },
    )

    expect(renderMarkdown(conv)).toContain("![shot.png](data:image/png;base64,aGVsbG8=)")
    const without = renderMarkdown(conv, { includeFiles: false })
    expect(without).not.toContain("data:image")
    expect(without).toContain("- shot.png (image/png)")
  })

  test("redacts secrets in tool input, output and diff", async () => {
    const conv = await loadConversation(
      session(),
      [
        {
          info: { role: "assistant", time: { created: 1700000000000 } },
          parts: [
            {
              type: "tool",
              tool: "write",
              state: {
                status: "completed",
                input: { path: "config.ts", content: `export const key = "${SECRET}"` },
                output: `wrote ${SECRET}`,
                metadata: { diff: `+export const key = "${SECRET}"` },
              },
            },
          ],
        },
      ],
      { redact: true, includeReasoning: true },
    )

    const md = renderMarkdown(conv)
    expect(md).not.toContain(SECRET)
    expect(md).toContain("[REDACTED: api key]")
  })
})

function ctxFor(dir: string) {
  return {
    location: { directory: dir },
    session: {
      get: async () => session({ directory: dir }),
      context: async () => [
        { info: { role: "user", time: { created: 1700000000000 } }, parts: [{ type: "text", text: "Hello Markdown" }] },
      ],
    },
  }
}

describe("markdown export files", () => {
  test("--format md writes only a .md file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-md-"))
    try {
      const result = await exportCurrentSessionV2(ctxFor(dir), "ses_md", { format: "md", title: "Test" })

      expect(result.files).toHaveLength(1)
      expect(result.files[0].endsWith(".md")).toBe(true)
      expect(path.basename(result.files[0]).startsWith("Test-")).toBe(true)
      expect(result.bytes).toBeGreaterThan(0)

      const files = await readdir(path.join(dir, "exports"))
      expect(files.filter((file) => file.endsWith(".html"))).toHaveLength(0)
      expect(files.filter((file) => file.endsWith(".json"))).toHaveLength(0)

      const md = await readFile(result.files[0], "utf-8")
      expect(md).toContain("# Test")
      expect(md).toContain("Hello Markdown")
      expect(md).toContain("for interactive view")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("--format html,md,json writes all three files", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-md-"))
    try {
      const result = await exportCurrentSessionV2(ctxFor(dir), "ses_md", { format: "html,md,json" })

      expect(result.files).toHaveLength(3)
      const htmlFile = result.files.find((file) => file.endsWith(".html"))!
      const mdFile = result.files.find((file) => file.endsWith(".md"))!
      const jsonFile = result.files.find((file) => file.endsWith(".json"))!

      expect(await readFile(htmlFile, "utf-8")).toContain("Hello Markdown")
      expect(await readFile(mdFile, "utf-8")).toContain("Hello Markdown")
      expect(JSON.parse(await readFile(jsonFile, "utf-8")).meta.title).toBe("Markdown Test")
      expect(path.basename(mdFile).replace(/\.md$/, ".html")).toBe(path.basename(htmlFile))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
