import { describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import * as path from "node:path"
import type { Conversation } from "../plugins/export-session.ts"
import {
  exportCurrentSessionV2,
  loadConversation,
  parseExportArgs,
  renderJson,
} from "../plugins/export-session.ts"

const SECRET = `sk-${"a".repeat(30)}`

function session(overrides: Record<string, unknown> = {}) {
  return {
    id: "ses_json",
    title: "JSON Test",
    model: JSON.stringify({ id: "model-x", providerID: "prov" }),
    directory: "/tmp/proj",
    time: { created: 1700000000000, updated: 1700000010000 },
    tokens: { input: 10, output: 20, reasoning: 5 },
    cost: 0.0123,
    ...overrides,
  }
}

function toolMessage(tool: string, state: Record<string, unknown>) {
  return {
    info: { role: "assistant", providerID: "prov", modelID: "model-x", time: { created: 1700000001000 } },
    parts: [{ type: "tool", tool, state }],
  }
}

async function richConversation(): Promise<Conversation> {
  return loadConversation(
    session(),
    [
      {
        info: { role: "user", time: { created: 1700000000000 } },
        parts: [{ type: "text", text: "Hello **JSON**" }],
      },
      {
        info: { role: "assistant", providerID: "prov", modelID: "model-x", time: { created: 1700000001000 } },
        parts: [
          { type: "reasoning", text: "I should think first" },
          {
            type: "tool",
            tool: "edit",
            state: {
              status: "completed",
              input: { path: "src/a.ts", oldString: "old", newString: "new" },
              output: "Applied edit",
              metadata: { diff: "@@ -1 +1 @@\n-old\n+new", filediff: { additions: 1, deletions: 1 } },
              time: { start: 1000, end: 1234 },
              attachments: [{ mime: "image/png", filename: "shot.png", dataUri: "data:image/png;base64,aGVsbG8=" }],
            },
          },
          { type: "text", text: "Done." },
        ],
      },
    ],
    { redact: true, includeReasoning: true },
  )
}

async function secretToolConversation(redact: boolean | "none"): Promise<Conversation> {
  return loadConversation(
    session(),
    [
      toolMessage("write", {
        status: "completed",
        input: { path: "config.ts", content: `export const key = "${SECRET}"` },
        output: `wrote ${SECRET}`,
        metadata: { diff: `+export const key = "${SECRET}"` },
      }),
    ],
    { redact, includeReasoning: true },
  )
}

describe("renderJson schema", () => {
  test("emits meta, messages, stats and files", async () => {
    const json = JSON.parse(renderJson(await richConversation(), {}))

    expect(json.meta).toMatchObject({
      title: "JSON Test",
      model: "prov/model-x",
      directory: "/tmp/proj",
      tokens: { input: 10, output: 20, reasoning: 5 },
      cost: 0.0123,
    })
    expect(typeof json.meta.created).toBe("string")
    expect(typeof json.meta.updated).toBe("string")

    expect(json.messages).toHaveLength(2)
    expect(json.messages[0]).toMatchObject({ index: 0, role: "user" })
    expect(typeof json.messages[0].timestamp).toBe("string")
    expect(json.messages[0].items[0]).toMatchObject({
      kind: "text",
      text: "Hello **JSON**",
      html: expect.stringContaining("<strong>JSON</strong>"),
    })

    const reasoning = json.messages[1].items.find((item: any) => item.kind === "reasoning")
    expect(reasoning).toMatchObject({ text: "I should think first" })
    expect(reasoning.html).toContain("I should think first")

    const tool = json.messages[1].items.find((item: any) => item.kind === "tool")
    expect(tool).toMatchObject({
      name: "edit",
      status: "completed",
      duration: 234,
      input: { path: "src/a.ts", oldString: "old", newString: "new" },
      output: "Applied edit",
      diff: "@@ -1 +1 @@\n-old\n+new",
    })
    expect(tool.attachments).toEqual([
      {
        mime: "image/png",
        filename: "shot.png",
        url: null,
        dataUri: "data:image/png;base64,aGVsbG8=",
      },
    ])

    expect(json.stats).toEqual({ turns: 2, tools: 1, files: 1 })
    expect(json.files).toEqual([{ path: "src/a.ts", additions: 1, deletions: 1 }])
  })

  test("reasoning is included by default and omitted on request", async () => {
    const conv = await richConversation()
    const withReasoning = JSON.parse(renderJson(conv))
    const withoutReasoning = JSON.parse(renderJson(conv, { includeReasoning: false }))

    expect(withReasoning.messages.some((m: any) => m.items.some((i: any) => i.kind === "reasoning"))).toBe(true)
    expect(withoutReasoning.messages.some((m: any) => m.items.some((i: any) => i.kind === "reasoning"))).toBe(false)
  })

  test("redacts secrets in tool input, output and diff", async () => {
    const conv = await secretToolConversation(true)

    const rendered = renderJson(conv)
    const json = JSON.parse(rendered)
    const tool = json.messages[0].items[0]

    expect(rendered).not.toContain(SECRET)
    expect(tool.input.content).toContain("[REDACTED: api key]")
    expect(tool.output).toContain("[REDACTED: api key]")
    expect(tool.diff).toContain("[REDACTED: api key]")
  })

  test("redaction can be turned off or disabled with none", async () => {
    const off = await secretToolConversation(false)
    const none = await secretToolConversation("none")

    expect(renderJson(off, { redact: false })).toContain(SECRET)
    expect(renderJson(none, { redact: "none" })).toContain(SECRET)
  })

  test("files aggregates every path from a multi-file edit", async () => {
    const conv = await loadConversation(
      session(),
      [
        toolMessage("edit", {
          status: "completed",
          input: { path: "a.ts" },
          output: "two files",
          metadata: {
            files: [
              { file: "a.ts", additions: 2, deletions: 1, patch: "@@ -1 +1,2 @@\n-a\n+b\n+c" },
              { file: "b.ts", additions: 3, deletions: 0, patch: "@@ -0,0 +1,3 @@\n+x\n+y\n+z" },
            ],
          },
        }),
      ],
      { redact: true, includeReasoning: true },
    )

    const json = JSON.parse(renderJson(conv))
    expect(json.files).toEqual([
      { path: "a.ts", additions: 2, deletions: 1 },
      { path: "b.ts", additions: 3, deletions: 0 },
    ])
    expect(json.stats.files).toBe(2)
  })

  test("includeFiles false drops embedded data URIs", async () => {
    const json = JSON.parse(renderJson(await richConversation(), { includeFiles: false }))
    const tool = json.messages[1].items.find((item: any) => item.kind === "tool")
    expect(tool.attachments[0].dataUri).toBeUndefined()
  })
})

function ctxFor(dir: string) {
  return {
    location: { directory: dir },
    session: {
      get: async () => session({ directory: dir }),
      context: async () => [
        { info: { role: "user", time: { created: 1700000000000 } }, parts: [{ type: "text", text: "Hello JSON" }] },
      ],
    },
  }
}

describe("json export files", () => {
  test("--format json writes only a .json file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-json-"))
    try {
      const result = await exportCurrentSessionV2(ctxFor(dir), "ses_json", { format: "json", title: "Test" })

      expect(result.files).toHaveLength(1)
      expect(result.files[0].endsWith(".json")).toBe(true)
      expect(path.basename(result.files[0]).startsWith("Test-")).toBe(true)
      expect(result.bytes).toBeGreaterThan(0)

      const files = await readdir(path.join(dir, "exports"))
      expect(files.filter((file) => file.endsWith(".html"))).toHaveLength(0)

      const json = JSON.parse(await readFile(result.files[0], "utf-8"))
      expect(json.meta.title).toBe("Test")
      expect(json.messages[0].items[0]).toMatchObject({ kind: "text", text: "Hello JSON" })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("--format html,json writes both files from one pass", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-json-"))
    try {
      const result = await exportCurrentSessionV2(ctxFor(dir), "ses_json", { format: "html,json" })

      expect(result.files).toHaveLength(2)
      const htmlFile = result.files.find((file) => file.endsWith(".html"))!
      const jsonFile = result.files.find((file) => file.endsWith(".json"))!
      expect(htmlFile).toBeDefined()
      expect(jsonFile).toBeDefined()

      expect(await readFile(htmlFile, "utf-8")).toContain("Hello JSON")
      expect(JSON.parse(await readFile(jsonFile, "utf-8")).meta.title).toBe("JSON Test")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("a bare --output base writes base.html and base.json", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-json-"))
    try {
      const base = path.join(dir, "reports")
      const result = await exportCurrentSessionV2(ctxFor(dir), "ses_json", { format: "html,json", output: base })

      expect(result.files.sort()).toEqual([`${base}.html`, `${base}.json`])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("an explicit .html output becomes .html plus .json", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-json-"))
    try {
      const output = path.join(dir, "custom.html")
      const result = await exportCurrentSessionV2(ctxFor(dir), "ses_json", { format: "html,json", output })

      expect(result.files.sort()).toEqual([path.join(dir, "custom.html"), path.join(dir, "custom.json")])
      expect(await readFile(path.join(dir, "custom.json"), "utf-8")).toContain('"title": "JSON Test"')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe("json format arguments", () => {
  test("parses --no-include-reasoning", () => {
    expect(parseExportArgs("--no-include-reasoning")).toEqual({ includeReasoning: false })
  })

  test("legacy export-html alias maps to html", () => {
    expect(parseExportArgs("--format=export-html")).toEqual({ format: "html" })
  })
})
