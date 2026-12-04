import { describe, expect, test } from "bun:test"
import type { Conversation } from "../plugins/export-session.ts"
import { parseExportArgs, loadConversation } from "../plugins/export-session.ts"

type Item = Conversation["messages"][number]["items"][number]
type ItemOfKind<K extends Item["kind"]> = Extract<Item, { kind: K }>

/** Find the first item of a given kind and narrow it to that variant. */
function firstItem<K extends Item["kind"]>(conv: Conversation, kind: K): ItemOfKind<K> {
  const found = conv.messages.flatMap((m) => m.items).find((i) => i.kind === kind)
  if (!found) throw new Error(`expected a ${kind} item`)
  return found as ItemOfKind<K>
}

describe("parseExportArgs", () => {
  test("empty text returns defaults", () => {
    expect(parseExportArgs("")).toEqual({})
    expect(parseExportArgs("   ")).toEqual({})
  })

  test("parses --output with a space", () => {
    expect(parseExportArgs("--output report.html")).toEqual({ output: "report.html" })
  })

  test("parses --output with equals", () => {
    expect(parseExportArgs("--output=report.html")).toEqual({ output: "report.html" })
  })

  test("parses --theme", () => {
    expect(parseExportArgs("--theme dark")).toEqual({ theme: "dark" })
    expect(parseExportArgs("--theme=light")).toEqual({ theme: "light" })
    expect(parseExportArgs("--theme auto")).toEqual({ theme: "auto" })
  })

  test("parses --include-reasoning", () => {
    expect(parseExportArgs("--include-reasoning")).toEqual({ includeReasoning: true })
  })

  test("parses --no-redact", () => {
    expect(parseExportArgs("--no-redact")).toEqual({ redact: false })
  })

  test("parses --open / --no-open", () => {
    expect(parseExportArgs("--open")).toEqual({ open: true })
    expect(parseExportArgs("--no-open")).toEqual({ open: false })
  })

  test("parses --title", () => {
    expect(parseExportArgs("--title=MySession")).toEqual({ title: "MySession" })
  })

  test("parses --format with multiple values", () => {
    expect(parseExportArgs("--format json")).toEqual({ format: "json" })
    expect(parseExportArgs("--format html,md")).toEqual({ format: "html,md" })
    expect(parseExportArgs("--format=export-html")).toEqual({ format: "html" })
  })
})

describe("loadConversation renders items", () => {
  test("text items have html field", async () => {
    const session: any = { id: "ses_raw", title: "Raw Text Test", model: "test/model", directory: "/tmp", time: { created: Date.now(), updated: Date.now() }, tokens: {}, cost: 0 }
    const messages = [
      { info: { role: "user", model: "test/model" }, parts: [{ type: "text", text: "Hello *world*" }] },
    ]
    const opts: any = { redact: false, includeReasoning: false }
    const conv = await loadConversation(session, messages, opts)

    expect(firstItem(conv, "text").html).toContain("<p>Hello <em>world</em></p>")
  })

  test("reasoning items have html field when included", async () => {
    const session: any = { id: "ses_raw", title: "Raw Text Test", model: "test/model", directory: "/tmp", time: { created: Date.now(), updated: Date.now() }, tokens: {}, cost: 0 }
    const messages = [
      { info: { role: "assistant", model: "test/model" }, parts: [{ type: "reasoning", text: "Let me think" }] },
    ]
    const opts: any = { redact: false, includeReasoning: true }
    const conv = await loadConversation(session, messages, opts)

    expect(firstItem(conv, "reasoning").html).toContain("Let me think")
  })

  test("tool items have input and output fields", async () => {
    const session: any = { id: "ses_raw", title: "Raw Text Test", model: "test/model", directory: "/tmp", time: { created: Date.now(), updated: Date.now() }, tokens: {}, cost: 0 }
    const messages = [
      { info: { role: "assistant", model: "test/model" }, parts: [{ type: "tool", tool: "read", state: { status: "completed", input: { path: "test.ts" }, output: "file content" } }] },
    ]
    const opts: any = { redact: false, includeReasoning: false }
    const conv = await loadConversation(session, messages, opts)

    const toolItem = firstItem(conv, "tool")
    expect(toolItem.kind).toBe("tool")
    expect(toolItem.input).toContain("test.ts")
    expect(toolItem.output).toBe("file content")
    // diff is only set when there's actual diff data
    expect(toolItem.diff).toBeUndefined()
  })

  test("tool items have diff when diff data exists", async () => {
    const session: any = { id: "ses_raw", title: "Raw Text Test", model: "test/model", directory: "/tmp", time: { created: Date.now(), updated: Date.now() }, tokens: {}, cost: 0 }
    const messages = [
      { info: { role: "assistant", model: "test/model" }, parts: [{ type: "tool", tool: "edit", state: { status: "completed", input: { path: "a.ts" }, output: "done", metadata: { diff: "- x\n+ y" } } }] },
    ]
    const opts: any = { redact: false, includeReasoning: false }
    const conv = await loadConversation(session, messages, opts)

    const toolItem = firstItem(conv, "tool")
    expect(toolItem.kind).toBe("tool")
    expect(toolItem.diff).toBe("- x\n+ y")
  })
})