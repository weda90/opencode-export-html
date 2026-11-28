import { describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import * as path from "node:path"
import {
  parseExportArgs,
  exportCurrentSessionV2,
  loadConversation,
  renderDocument,
  writeJson,
  writeMd,
} from "../plugins/export-html.ts"

describe("parseExportArgs --format", () => {
  test("default format is html when not specified", () => {
    expect(parseExportArgs("")).toEqual({})
    expect(parseExportArgs("--output report.html")).toEqual({ output: "report.html" })
  })

  test("parses --format with single value", () => {
    expect(parseExportArgs("--format json")).toEqual({ format: "json" })
    expect(parseExportArgs("--format=md")).toEqual({ format: "md" })
    expect(parseExportArgs("--format html")).toEqual({ format: "html" })
  })

  test("parses --format with comma-separated values", () => {
    expect(parseExportArgs("--format json,md")).toEqual({ format: "json,md" })
    expect(parseExportArgs("--format json,md,html")).toEqual({ format: "json,md,html" })
    expect(parseExportArgs("--format=json,html")).toEqual({ format: "json,html" })
  })

  test("rejects invalid format", () => {
    expect(() => parseExportArgs("--format xml")).toThrow("Invalid format: xml")
    expect(() => parseExportArgs("--format json,xml")).toThrow("Invalid format: xml")
  })

  test("allows equals syntax for comma-separated formats", () => {
    expect(parseExportArgs("--format=json,md")).toEqual({ format: "json,md" })
    expect(parseExportArgs("--format=json,md,html")).toEqual({ format: "json,md,html" })
  })

  test("parses --no-include-reasoning", () => {
    expect(parseExportArgs("--no-include-reasoning")).toEqual({ includeReasoning: false })
  })
})

describe("JSON export schema", () => {
  test("writeJson produces valid schema with required fields", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-json-test-"))
    try {
      const conversation: any = {
        meta: {
          id: "ses_test",
          title: "Test Session",
          model: { providerID: "test", id: "model-1" },
          agent: "test-agent",
          directory: dir,
          created: Date.now(),
          updated: Date.now(),
          tokens: { input: 100, output: 200, reasoning: 50 },
          cost: 0.001,
        },
        stats: { messages: 2, tools: 1, errors: 0, reasoning: 1, redactions: 0 },
        messages: [
          {
            role: "user",
            providerID: "test",
            modelID: "model-1",
            created: Date.now() - 1000,
            completed: Date.now() - 500,
            finish: "completed",
            items: [
              { kind: "text", role: "user", html: "<p>Hello</p>", rawText: "Hello" },
            ],
          },
          {
            role: "assistant",
            providerID: "test",
            modelID: "model-1",
            created: Date.now() - 500,
            completed: Date.now(),
            finish: "completed",
            items: [
              { kind: "reasoning", html: "<p>Thinking</p>", rawText: "Thinking" },
              { kind: "tool", tool: "read", title: "Read file", status: "completed", rawInput: '{"path": "test.ts"}', rawOutput: "content", rawDiff: undefined, filePath: "test.ts", additions: 0, deletions: 0 },
            ],
          },
        ],
      }

      const opts: any = { format: "json", redact: false, includeReasoning: true }
      const file = await writeJson(conversation, opts, dir)

      const content = await readFile(file, "utf-8")
      const json = JSON.parse(content)

      // Check schema version
      expect(json.schemaVersion).toBe(1)
      expect(json.source).toBe("opencode-export-html")
      expect(json.meta).toBeDefined()
      expect(json.stats).toBeDefined()
      expect(json.messages).toBeDefined()
      expect(Array.isArray(json.messages)).toBe(true)
      expect(json.messages.length).toBe(2)

      // Check first message
      expect(json.messages[0].role).toBe("user")
      expect(json.messages[0].items.length).toBe(1)
      expect(json.messages[0].items[0].kind).toBe("text")
      expect(json.messages[0].items[0].text).toBe("Hello")
      expect(json.messages[0].items[0].html).toBe("<p>Hello</p>")

      // Check second message with reasoning and tool
      expect(json.messages[1].role).toBe("assistant")
      expect(json.messages[1].items.length).toBe(2)
      expect(json.messages[1].items[0].kind).toBe("reasoning")
      expect(json.messages[1].items[0].text).toBe("Thinking")
      expect(json.messages[1].items[1].kind).toBe("tool")
      expect(json.messages[1].items[1].tool).toBe("read")
      expect(json.messages[1].items[1].command).toBe('{"path": "test.ts"}')
      expect(json.messages[1].items[1].output).toBe("content")
    } finally {
      await rm(dir, { recursive: true })
    }
  })

  test("writeJson respects includeReasoning=false", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-json-test-"))
    try {
      const conversation: any = {
        meta: { id: "ses_test", title: "Test", model: { providerID: "test", id: "m" }, agent: "a", directory: dir, created: 0, updated: 0, tokens: { input: 0, output: 0, reasoning: 0 }, cost: 0 },
        stats: { messages: 1, tools: 0, errors: 0, reasoning: 1, redactions: 0 },
        messages: [
          {
            role: "assistant",
            created: Date.now(),
            items: [
              { kind: "reasoning", html: "<p>Thinking</p>", rawText: "Thinking" },
              { kind: "text", role: "assistant", html: "<p>Done</p>", rawText: "Done" },
            ],
          },
        ],
      }

      const opts: any = { format: "json", redact: false, includeReasoning: false }
      const file = await writeJson(conversation, opts, dir)

      const content = await readFile(file, "utf-8")
      const json = JSON.parse(content)

      // Reasoning should be excluded when includeReasoning=false
      expect(json.messages[0].items.length).toBe(1)
      expect(json.messages[0].items[0].kind).toBe("text")
    } finally {
      await rm(dir, { recursive: true })
    }
  })

  test("writeJson includes raw text fields for tools", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-json-test-"))
    try {
      const conversation: any = {
        meta: { id: "ses_test", title: "Test", model: { providerID: "test", id: "m" }, agent: "a", directory: dir, created: 0, updated: 0, tokens: { input: 0, output: 0, reasoning: 0 }, cost: 0 },
        stats: { messages: 1, tools: 1, errors: 0, reasoning: 0, redactions: 0 },
        messages: [
          {
            role: "assistant",
            created: Date.now(),
            items: [
              {
                kind: "tool",
                tool: "edit",
                title: "Edit file",
                status: "completed",
                rawInput: '{"path": "a.ts", "old": "x", "new": "y"}',
                rawOutput: "OK",
                rawDiff: "- x\n+ y",
                filePath: "a.ts",
                additions: 1,
                deletions: 1,
              },
            ],
          },
        ],
      }

      const opts: any = { format: "json", redact: false, includeReasoning: true }
      const file = await writeJson(conversation, opts, dir)

      const content = await readFile(file, "utf-8")
      const json = JSON.parse(content)

      const toolItem = json.messages[0].items[0]
      expect(toolItem.kind).toBe("tool")
      expect(toolItem.command).toBe('{"path": "a.ts", "old": "x", "new": "y"}')
      expect(toolItem.input).toBe('{"path": "a.ts", "old": "x", "new": "y"}')
      expect(toolItem.output).toBe("OK")
      expect(toolItem.diff).toBe("- x\n+ y")
      expect(toolItem.filePath).toBe("a.ts")
      expect(toolItem.additions).toBe(1)
      expect(toolItem.deletions).toBe(1)
    } finally {
      await rm(dir, { recursive: true })
    }
  })
})

describe("exportCurrentSessionV2 multi-format export", () => {
  test("writes multiple format files from single loadConversation pass", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-multi-"))
    try {
      const session = {
        id: "ses_multi",
        title: "Multi Format Test",
        model: "test/model",
        agent: "test",
        directory: dir,
        time: { created: Date.now(), updated: Date.now() },
        tokens: { input: 10, output: 20, reasoning: 5 },
        cost: 0,
      }

      const messages = [
        { info: { role: "user", model: "test/model" }, parts: [{ type: "text", text: "Hello" }] },
      ]

      // Mock ctx with session.context for resolveSessionMessages
      const ctx: any = {
        session: {
          get: async () => session,
          context: async () => messages,
        },
        location: { directory: dir },
        tool: { transform: () => {} },
        command: { transform: () => {} },
      }

      const opts: any = { format: "json,html", redact: false, includeReasoning: true }
      const { files, conversation } = await exportCurrentSessionV2(ctx, session.id, opts)

      expect(files.length).toBe(2)
      const htmlFile = files.find(f => f.endsWith(".html"))
      const jsonFile = files.find(f => f.endsWith(".json"))
      expect(htmlFile).toBeDefined()
      expect(jsonFile).toBeDefined()

      // Verify HTML file exists and has content
      const htmlContent = await readFile(htmlFile!, "utf-8")
      expect(htmlContent).toContain("<!doctype html>")
      expect(htmlContent).toContain("Multi Format Test")

      // Verify JSON file exists and has valid schema
      const jsonContent = await readFile(jsonFile!, "utf-8")
      const json = JSON.parse(jsonContent)
      expect(json.schemaVersion).toBe(1)
      expect(json.messages.length).toBe(1)
    } finally {
      await rm(dir, { recursive: true })
    }
  })

  test("writes only html when format is html (default)", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-html-only-"))
    try {
      const session = {
        id: "ses_html",
        title: "HTML Only Test",
        model: "test/model",
        agent: "test",
        directory: dir,
        time: { created: Date.now(), updated: Date.now() },
        tokens: { input: 10, output: 20, reasoning: 5 },
        cost: 0,
      }

      const messages = [
        { info: { role: "user", model: "test/model" }, parts: [{ type: "text", text: "Hello" }] },
      ]

      const ctx: any = {
        session: {
          get: async () => session,
          context: async () => messages,
        },
        location: { directory: dir },
        tool: { transform: () => {} },
        command: { transform: () => {} },
      }

      const opts: any = { format: "html", redact: false, includeReasoning: false }
      const { files, conversation } = await exportCurrentSessionV2(ctx, session.id, opts)

      expect(files.length).toBe(1)
      expect(files[0]).toContain(".html")
    } finally {
      await rm(dir, { recursive: true })
    }
  })

  test("writes only json when format is json", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-json-only-"))
    try {
      const session = {
        id: "ses_json",
        title: "JSON Only Test",
        model: "test/model",
        agent: "test",
        directory: dir,
        time: { created: Date.now(), updated: Date.now() },
        tokens: { input: 10, output: 20, reasoning: 5 },
        cost: 0,
      }

      const messages = [
        { info: { role: "user", model: "test/model" }, parts: [{ type: "text", text: "Hello" }] },
      ]

      const ctx: any = {
        session: {
          get: async () => session,
          context: async () => messages,
        },
        location: { directory: dir },
        tool: { transform: () => {} },
        command: { transform: () => {} },
      }

      const opts: any = { format: "json", redact: false, includeReasoning: true }
      const { files, conversation } = await exportCurrentSessionV2(ctx, session.id, opts)

      expect(files.length).toBe(1)
      expect(files[0]).toContain(".json")
    } finally {
      await rm(dir, { recursive: true })
    }
  })
})

describe("export-session status file includes files[]", () => {
  test("status file has files array when multiple formats exported", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-status-"))
    try {
      const { writeExportStatus } = await import("../plugins/export-html.ts")

      const files = [
        path.join(dir, "exports", "status-test-20261128.json"),
        path.join(dir, "exports", "status-test-20261128.html"),
      ]

      await writeExportStatus(dir, {
        status: "done",
        started: Date.now(),
        file: files[0],
        files,
        messages: 1,
        tools: 0,
      })

      const statusFile = path.join(dir, "exports", ".export-session.json")
      const status = JSON.parse(await readFile(statusFile, "utf-8"))

      expect(status.status).toBe("done")
      expect(status.files).toBeDefined()
      expect(Array.isArray(status.files)).toBe(true)
      expect(status.files.length).toBe(2)
      // Also check backward compatibility field
      expect(status.file).toBe(status.files[0])
    } finally {
      await rm(dir, { recursive: true })
    }
  })
})

describe("loadConversation includes rawText on items", () => {
  test("text items have rawText field", async () => {
    const session: any = { id: "ses_raw", title: "Raw Text Test", model: "test/model", directory: "/tmp", time: { created: Date.now(), updated: Date.now() }, tokens: {}, cost: 0 }
    const messages = [
      { info: { role: "user", model: "test/model" }, parts: [{ type: "text", text: "Hello *world*" }] },
    ]
    const opts: any = { redact: false, includeReasoning: false }
    const conv = await loadConversation(session, messages, opts)

    expect(conv.messages[0].items[0].kind).toBe("text")
    expect(conv.messages[0].items[0].rawText).toBe("Hello *world*")
    expect(conv.messages[0].items[0].html).toContain("<p>Hello <em>world</em></p>")
  })

  test("reasoning items have rawText field when included", async () => {
    const session: any = { id: "ses_raw", title: "Raw Text Test", model: "test/model", directory: "/tmp", time: { created: Date.now(), updated: Date.now() }, tokens: {}, cost: 0 }
    const messages = [
      { info: { role: "assistant", model: "test/model" }, parts: [{ type: "reasoning", text: "Let me think" }] },
    ]
    const opts: any = { redact: false, includeReasoning: true }
    const conv = await loadConversation(session, messages, opts)

    expect(conv.messages[0].items[0].kind).toBe("reasoning")
    expect(conv.messages[0].items[0].rawText).toBe("Let me think")
  })

  test("tool items have rawInput and rawOutput fields", async () => {
    const session: any = { id: "ses_raw", title: "Raw Text Test", model: "test/model", directory: "/tmp", time: { created: Date.now(), updated: Date.now() }, tokens: {}, cost: 0 }
    const messages = [
      { info: { role: "assistant", model: "test/model" }, parts: [{ type: "tool", tool: "read", state: { status: "completed", input: { path: "test.ts" }, output: "file content" } }] },
    ]
    const opts: any = { redact: false, includeReasoning: false }
    const conv = await loadConversation(session, messages, opts)

    const toolItem = conv.messages[0].items[0]
    expect(toolItem.kind).toBe("tool")
    expect(toolItem.rawInput).toBeDefined()
    expect(toolItem.rawOutput).toBeDefined()
    // rawDiff is only set when there's actual diff data
    expect(toolItem.rawDiff).toBeUndefined()
  })

  test("tool items have rawDiff when diff data exists", async () => {
    const session: any = { id: "ses_raw", title: "Raw Text Test", model: "test/model", directory: "/tmp", time: { created: Date.now(), updated: Date.now() }, tokens: {}, cost: 0 }
    const messages = [
      { info: { role: "assistant", model: "test/model" }, parts: [{ type: "tool", tool: "edit", state: { status: "completed", input: { path: "a.ts" }, output: "done", metadata: { diff: "- x\n+ y" } } }] },
    ]
    const opts: any = { redact: false, includeReasoning: false }
    const conv = await loadConversation(session, messages, opts)

    const toolItem = conv.messages[0].items[0]
    expect(toolItem.kind).toBe("tool")
    expect(toolItem.rawDiff).toBe("- x\n+ y")
  })
})

describe("MD export", () => {
  function hhmm(ts: number): string {
    const d = new Date(ts)
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
  }

  function baseConversation(dir: string, title: string): any {
    return {
      meta: {
        id: "ses_md",
        title,
        model: { providerID: "test", id: "model-1" },
        agent: "a",
        directory: dir,
        created: 0,
        updated: 0,
        tokens: { input: 0, output: 0, reasoning: 0 },
        cost: 0,
      },
      stats: { messages: 2, tools: 1, errors: 0, reasoning: 1, redactions: 0 },
      messages: [
        {
          role: "user",
          created: 1700000000000,
          items: [{ kind: "text", role: "user", html: "<p>Hello</p>", rawText: "Hello" }],
        },
        {
          role: "assistant",
          created: 1700000060000,
          items: [
            { kind: "reasoning", html: "<p>Thinking</p>", rawText: "Thinking" },
            { kind: "text", role: "assistant", html: "<p>Done</p>", rawText: "Done" },
            {
              kind: "tool",
              tool: "read",
              title: "Read file",
              status: "completed",
              rawInput: '{"path": "test.ts"}',
              output: "content",
              rawOutput: "content",
              filePath: "test.ts",
            },
            { kind: "annotation", text: "step: 5 out / 3 in · $0.001" },
          ],
        },
      ],
    }
  }

  test("writeMd writes human-readable markdown: title, turn headers, paragraphs, reasoning, tools, annotations", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-md-"))
    try {
      const conversation = baseConversation(dir, "MD Session")
      const opts: any = { format: "md", redact: false, includeReasoning: true }
      const file = await writeMd(conversation, opts, dir)

      expect(file).toMatch(/\.md$/)
      const content = await readFile(file, "utf-8")

      expect(content).toContain("# MD Session")
      expect(content).toContain("Session ses_md")

      expect(content).toMatch(new RegExp(`## 1 · user · ${hhmm(1700000000000)}`))
      expect(content).toContain("Hello")

      expect(content).toMatch(new RegExp(`## 2 · assistant · ${hhmm(1700000060000)}`))
      expect(content).toContain("> **Reasoning**")
      expect(content).toContain("> Thinking")
      expect(content).toContain("Done")

      expect(content).toContain("**Tool `read`** — completed")
      expect(content).toContain("```bash")
      expect(content).toContain("$ Read file")
      expect(content).toContain("```text")
      expect(content).toContain("content")

      expect(content).toContain("*step: 5 out / 3 in · $0.001*")
    } finally {
      await rm(dir, { recursive: true })
    }
  })

  test("writeMd removes reasoning when includeReasoning is false", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-md-"))
    try {
      const conversation = baseConversation(dir, "No Reasoning")
      const opts: any = { format: "md", redact: false, includeReasoning: false }
      const file = await writeMd(conversation, opts, dir)
      const content = await readFile(file, "utf-8")

      expect(content).not.toContain("> **Reasoning**")
      expect(content).not.toContain("Thinking")
      expect(content).toContain("Done")
    } finally {
      await rm(dir, { recursive: true })
    }
  })

  test("writeMd shows redacted values inline via rawText", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-md-redact-"))
    try {
      const session: any = { id: "ses_red", title: "Redact", model: "test/model", directory: dir, time: { created: 0, updated: 0 }, tokens: {}, cost: 0 }
      const messages = [
        { info: { role: "user", model: "test/model" }, parts: [{ type: "text", text: "key is sk-1234567890abcdefghij" }] },
      ]
      const opts: any = { redact: true, includeReasoning: false }
      const conv = await loadConversation(session, messages, opts)
      const mdFile = await writeMd(conv, { ...opts, format: "md" }, dir)
      const content = await readFile(mdFile, "utf-8")

      expect(content).toContain("[REDACTED: api key]")
      expect(content).not.toContain("sk-1234567890abcdefghij")
    } finally {
      await rm(dir, { recursive: true })
    }
  })

  test("writeMd honors --output as base path without double extension", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-md-base-"))
    try {
      const conversation = baseConversation(dir, "Base")
      const file = await writeMd(conversation, { format: "md", output: "exports/custom.html" }, dir)
      expect(file).toBe(path.join(dir, "exports/custom.md"))
      expect(file).not.toContain(".md.md")
      const content = await readFile(file, "utf-8")
      expect(content).toContain("# Base")
    } finally {
      await rm(dir, { recursive: true })
    }
  })

  test("exportCurrentSessionV2 writes .md alongside .html for md,html", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-md-multi-"))
    try {
      const session = {
        id: "ses_md_multi",
        title: "MD Multi",
        model: "test/model",
        agent: "test",
        directory: dir,
        time: { created: Date.now(), updated: Date.now() },
        tokens: { input: 10, output: 20, reasoning: 5 },
        cost: 0,
      }
      const messages = [
        { info: { role: "user", model: "test/model" }, parts: [{ type: "text", text: "Hello from md" }] },
      ]
      const ctx: any = {
        session: {
          get: async () => session,
          context: async () => messages,
        },
        location: { directory: dir },
        tool: { transform: () => {} },
        command: { transform: () => {} },
      }

      const opts: any = { format: "md,html", redact: false, includeReasoning: true }
      const { files } = await exportCurrentSessionV2(ctx, session.id, opts)

      expect(files.length).toBe(2)
      const mdFile = files.find((f) => f.endsWith(".md"))
      const htmlFile = files.find((f) => f.endsWith(".html"))
      expect(mdFile).toBeDefined()
      expect(htmlFile).toBeDefined()

      const mdContent = await readFile(mdFile!, "utf-8")
      expect(mdContent).toContain("# MD Multi")
      expect(mdContent).toContain("Hello from md")
      const htmlContent = await readFile(htmlFile!, "utf-8")
      expect(htmlContent).toContain("<!doctype html>")
    } finally {
      await rm(dir, { recursive: true })
    }
  })
})