import { describe, expect, test } from "bun:test"
import {
  applyRedaction,
  escapeHtml,
  isExportHtmlPrompt,
  loadConversation,
  markdownToHtml,
  renderDocument,
  sessionFetch,
  slugify,
  type Conversation,
  type ExportOptions,
} from "../plugins/export-session.ts"
import basicFixture from "./fixtures/basic.json"
import shortFixture from "./fixtures/short.json"
import editFixture from "./fixtures/edit.json"
import writeFixture from "./fixtures/write.json"
import selfExportFixture from "./fixtures/self-export.json"
import * as fs from "node:fs"

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1
}

describe("slugify", () => {
  test("sanitizes titles into safe filenames", () => {
    expect(slugify("Build: auth system!?")).toBe("build-auth-system")
    expect(slugify("Contacts & Friends")).toBe("contacts-friends")
    expect(slugify("")).toBe("session")
    expect(slugify("  --  -")).toBe("session")
    expect(slugify("A".repeat(200)).length).toBeLessThanOrEqual(80)
  })
})

describe("escapeHtml", () => {
  test("escapes HTML metacharacters", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;")
  })
})

describe("applyRedaction", () => {
  test("redacts obvious secrets in all scopes", () => {
    const r = applyRedaction("key=sk-abcdefghijklmnopqrstuvwxyz ... done", "all")
    expect(r.count).toBe(1)
    expect(r.text).toContain("[REDACTED: api key]")
    expect(r.text).not.toContain("sk-")
  })
  test("redacts private key blocks (multiline)", () => {
    const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA123\n-----END RSA PRIVATE KEY-----"
    const r = applyRedaction(pem, "all")
    expect(r.count).toBe(1)
    expect(r.text).toBe("[REDACTED: private key]")
  })
  test("redacts bearer tokens, github tokens and {env:} refs", () => {
    const r = applyRedaction("Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345 ghp_abcdefghijklmnopqrstuvwxyz env {env:PATH}", "all")
    expect(r.text).toContain("[REDACTED: bearer token]")
    expect(r.text).toContain("[REDACTED: github token]")
    expect(r.text).toContain("[REDACTED: secret reference]")
  })
  test("redacts credential key:value pairs", () => {
    const r = applyRedaction(`config.password: "hunter22secret"`, "all")
    expect(r.count).toBe(1)
    expect(r.text).toContain("[REDACTED: credential]")
  })
  test("leaves ordinary prose untouched", () => {
    const r = applyRedaction("hello world, this is a normal sentence about tokens and secrets in code.", "all")
    expect(r.count).toBe(0)
    expect(r.text).toContain("hello world")
  })
  test("long hex/base64 only redacted in tool scope", () => {
    const hex = "1f2e3d4c5b6a7f8e9d0c1b2a3f4e5d6c7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c"
    expect(applyRedaction(hex, "all").count).toBe(0)
    expect(applyRedaction(hex, "tool").count).toBe(1)
  })
})

describe("sessionFetch", () => {
  test("v1 SDK client: substitutes path param from options.path", async () => {
    const seen: any = {}
    const client: any = {
      session: {
        get: (options: any) => {
          seen.get = options
          return Promise.resolve({ data: { id: options.path.id } })
        },
        messages: (options: any) => {
          seen.messages = options
          return Promise.resolve({ data: [{ info: { id: options.path.id }, parts: [] }] })
        },
      },
    }
    const session = await sessionFetch<any>(client, "get", "ses_abc123")
    const messages = await sessionFetch<any>(client, "messages", "ses_abc123")
    expect(seen.get.path?.id).toBe("ses_abc123")
    expect(seen.messages.path?.id).toBe("ses_abc123")
    expect(session.id).toBe("ses_abc123")
    expect(messages[0].info.id).toBe("ses_abc123")
  })

  test("v2 SDK client: positional (parameters, options) with sessionID key", async () => {
    const seen: any = {}
    const client: any = {
      session: {
        get(parameters: any, _options: any) {
          seen.get = parameters
          return Promise.resolve({ data: { id: parameters.sessionID } })
        },
        messages(parameters: any, _options: any) {
          seen.messages = parameters
          return Promise.resolve({ data: [{ info: { id: parameters.sessionID }, parts: [] }] })
        },
      },
    }
    const session = await sessionFetch<any>(client, "get", "ses_xyz789")
    const messages = await sessionFetch<any>(client, "messages", "ses_xyz789")
    expect(seen.get.sessionID).toBe("ses_xyz789")
    expect(seen.messages.sessionID).toBe("ses_xyz789")
    expect(session.id).toBe("ses_xyz789")
    expect(messages[0].info.id).toBe("ses_xyz789")
  })
})

describe("markdownToHtml", () => {
  test("renders markdown and discards injected HTML", async () => {
    const out = await markdownToHtml(
      "# Title\n\nSee <script>alert(1)</script><img src=x onerror=alert(2)> and [docs](https://example.com).",
    )
    expect(out).toContain("<h1>Title</h1>")
    expect(out).toContain('<a href="https://example.com">docs</a>')
    expect(out).not.toContain("alert(1)")
    expect(out).not.toContain("onerror")
    expect(out).not.toContain("<script")
  })
  test("syntax-highlights fenced code blocks at export time", async () => {
    const out = await markdownToHtml("```js\nconst x = 1\n```")
    expect(out).toContain('<code class="language-js hljs"')
    expect(out).toContain("hljs-keyword") // highlight.js token spans embedded
  })
})

describe("loadConversation", () => {
  const opts: ExportOptions = { redact: true }

  test("short fixture: no tools/reasoning, metadata parsed", async () => {
    const conv = await loadConversation((shortFixture as any).session, (shortFixture as any).messages, opts)
    expect(conv.meta.title).toBe("Quick question")
    expect(conv.meta.model).toEqual({ id: "gpt-4o-mini", providerID: "openai" })
    expect(conv.stats.tools).toBe(0)
    expect(conv.stats.reasoning).toBe(0)
    expect(conv.stats.redactions).toBe(0)
    expect(conv.messages.length).toBe(2)
  })

  test("basic fixture: tools/errors counted, synthetic parts filtered", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, opts)
    expect(conv.meta.title).toBe("Build authentication system")
    expect(conv.stats.messages).toBe(4)
    expect(conv.stats.tools).toBe(3) // two completed + one error
    expect(conv.stats.errors).toBe(1)
    expect(conv.stats.reasoning).toBe(1)

    const allText = conv.messages.map((m) => m.items.map((i) => (i.kind === "text" ? i.html : "")).join("")).join(" ")
    expect(allText).not.toContain("system-reminder")
    expect(allText).not.toContain("ignored retry text")
  })

  test("reasoning hidden by default, included as collapsed block with flag", async () => {
    const hidden = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const visible = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true, includeReasoning: true })
    const hiddenReasons = hidden.messages.flatMap((m) => m.items.filter((i) => i.kind === "reasoning"))
    const visibleReasons = visible.messages.flatMap((m) => m.items.filter((i) => i.kind === "reasoning"))
    expect(hiddenReasons.length).toBe(0)
    expect(visibleReasons.length).toBe(1)
  })

  test("secrets redacted by default, kept with redact:false", async () => {
    const on = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const off = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: false })
    expect(on.stats.redactions).toBeGreaterThan(0)
    expect(off.stats.redactions).toBe(0)

    const onText = JSON.stringify(on.messages)
    const offText = JSON.stringify(off.messages)
    expect(onText).toContain("[REDACTED:")
    expect(onText).not.toContain("sk-123456789012345678901234567890")
    expect(onText).not.toContain("gho_abcdefghijklmnopqrstuvwxyz1234567890")
    expect(offText).toContain("sk-123456789012345678901234567890")
  })

  test("edit fixture: diff and filePath captured from tool state metadata", async () => {
    const conv = await loadConversation((editFixture as any).session, (editFixture as any).messages, { redact: true })
    const tool = conv.messages.flatMap((m) => m.items).find((i) => i.kind === "tool")
    expect(tool?.kind).toBe("tool")
    if (tool?.kind === "tool") {
      expect(tool.tool).toBe("edit")
      expect(tool.filePath).toBe("/tmp/proj/app/Http/Controllers/TrackingController.php")
      expect(tool.diff).toContain("@@ -895,8 +895,9 @@")
      expect(tool.diff).toContain("-  data-jf=\"${value.jf_no}\"")
      expect(tool.diff).toContain("+  data-bs-target=\"#sendDocumentModal\"")
    }
  })

  test("write fixture: content and filePath captured, input replaced by path", async () => {
    const conv = await loadConversation((writeFixture as any).session, (writeFixture as any).messages, { redact: true })
    const tool = conv.messages.flatMap((m) => m.items).find((i) => i.kind === "tool")
    expect(tool?.kind).toBe("tool")
    if (tool?.kind === "tool") {
      expect(tool.tool).toBe("write")
      expect(tool.filePath).toBe("/tmp/proj/src/track.js")
      expect(tool.content).toContain('const url = "https://example.com?s=api&k=1"')
      expect(tool.content).toContain("<script>alert(1)</script>")
      expect(tool.input).toBe("/tmp/proj/src/track.js")
      expect(tool.input).not.toBe(JSON.stringify((writeFixture as any).messages[1].parts[1].state.input))
    }
  })

  test("self-export fixture: /export-html prompt and export_html tool stripped", async () => {
    const conv = await loadConversation((selfExportFixture as any).session, (selfExportFixture as any).messages, { redact: true })
    expect(conv.stats.messages).toBe(2)
    expect(conv.stats.tools).toBe(0)
    expect(conv.stats.errors).toBe(0)
    const texts = conv.messages.map((m) => m.items.map((i) => i.kind === "text" ? String((i as any).html ?? "") : "").join(" "))
    expect(texts.join(" ")).toContain("Normal question about the layout.")
    expect(texts.join(" ")).toContain("The header uses flexbox")
    expect(texts.join(" ")).not.toContain("export_html")
    expect(texts.join(" ")).not.toContain("offline-portable HTML report")
    expect(conv.messages.some((m) => m.items.some((i) => i.kind === "tool"))).toBe(false)
  })

  test("assistant turn with only an export_html tool call is dropped entirely", async () => {
    const session = (selfExportFixture as any).session
    const messages = [
      {
        info: (selfExportFixture as any).messages[1].info,
        parts: (selfExportFixture as any).messages[1].parts,
      },
    ]
    const conv = await loadConversation(session, messages, { redact: true })
    expect(conv.messages).toHaveLength(0)
  })
})

describe("isExportHtmlPrompt", () => {
  test("matches the slash-command template, ignores plain user text", () => {
    const cmd = (selfExportFixture as any).messages[0].parts[0].text as string
    expect(isExportHtmlPrompt(cmd, "user")).toBe(true)
    expect(isExportHtmlPrompt("Export the current conversation to a single-file, offline-portable HTML report using the `export_html` tool.", "user")).toBe(true)
    // Note: the merged branch no longer recognizes `export_session` as a prompt marker
    expect(isExportHtmlPrompt("Export the current conversation to a single-file, offline-portable HTML report using the `export_session` tool.", "user")).toBe(false)
    expect(
      isExportHtmlPrompt(
        "Call the `export_html` tool once to export this conversation to a single-file, offline-portable HTML report with these `$ARGUMENTS` mapped to its parameters, then reply with the absolute path and the export stats it returns.",
        "user",
      ),
    ).toBe(true)
    expect(
      isExportHtmlPrompt(
        "Call the `export_session` tool once to export this conversation to a single-file, offline-portable HTML report with these `$ARGUMENTS` mapped to its parameters, then reply with the absolute path and the export stats it returns.",
        "user",
      ),
    ).toBe(false)
    expect(isExportHtmlPrompt("offline-portable HTML report using the `export_html` tool.", "user")).toBe(true)
    // Note: the merged branch no longer recognizes `export_session` as a prompt marker
    expect(isExportHtmlPrompt("offline-portable HTML report using the `export_session` tool.", "user")).toBe(false)
    expect(isExportHtmlPrompt("Normal question about the layout.", "user")).toBe(false)
    expect(isExportHtmlPrompt("Export the conversation to a PDF.", "user")).toBe(false)
    expect(isExportHtmlPrompt(cmd, "assistant")).toBe(false)
    expect(isExportHtmlPrompt("", "user")).toBe(false)
  })
})

describe("renderDocument", () => {
  test("produces a self-contained single-file document", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")

    expect(doc.startsWith("<!doctype html>")).toBe(true)
    expect(doc).toContain('<html lang="en"')
    expect(doc).toContain("<style>")
    expect(doc).toContain('<button class="theme-btn" id="theme-btn"')
    expect(doc).toContain("Build authentication system")
    expect(doc).toContain("Generated")

    // exactly one <script>: our fixed inline runtime only
    expect(count(doc, "<script>")).toBe(1)
    expect(doc).toContain("getElementById")

    // no content HTML leaks through
    expect(doc).not.toContain("alert(1)")
    expect(doc).not.toContain("onerror")
    expect(doc).not.toContain("<script>alert")
    expect(doc).not.toContain("{env:OPENAI_API_KEY}")
    expect(doc).not.toContain("sk-123456789012345678901234567890")

    // tool calls rendered as <details class="toolcard"> in new template
    expect(count(doc, '<details class="toolcard"')).toBe(3)
    expect(doc).toContain("npm test")
    expect(doc).toContain('class="tool-status completed"')
    expect(doc).toContain("completed")

    // new template CSS tokens present
    expect(doc).toContain("--bg:")
    // --panel removed in new template; use --bg instead
    // font stack uses ui-monospace directly (no --mono token)
    expect(doc).toContain(".turn {")
    expect(doc).toContain(".diff-split {")
    expect(doc).toContain("details.toolcard {")
    // code blocks and copy buttons still rendered by markdownToHtml
    expect(doc).toContain('class="codewrap"')
    expect(doc).toContain('class="copy-btn"')
  })

  test("emitted client runtime parses and matches template.html", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")

    const script = doc.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ""
    expect(script.length).toBeGreaterThan(0)

    // regression: the exported <script> must be valid JS
    expect(() => new Function(script)).not.toThrow()

    // the inline runtime must carry theme toggling + copy-button handling
    expect(script).toContain("getElementById")
    expect(script).toContain("localStorage")
    expect(script).toContain("clipboard")
    expect(script).toContain("navigator.clipboard")
  })

  test("client parseDiff handles a real hunk", async () => {
    // replicate parseDiff from the emitted client runtime to guard its behaviour
    function parseDiff(text: string) {
      const rows: Array<{ t: "h" | "d" | "a" | "c"; x: string; o?: number; n?: number }> = []
      let o = 0, n = 0
      const lines = text.split("\n")
      if (lines[lines.length - 1] === "") lines.pop()
      for (const l of lines) {
        const m = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/)
        if (m) { o = +m[1]; n = +m[2]; rows.push({ t: "h", x: l }); continue; }
        const c = l[0], x = l.slice(1)
        if (c === "-") rows.push({ t: "d", o: o++, x })
        else if (c === "+") rows.push({ t: "a", n: n++, x })
        else rows.push({ t: "c", o: o++, n: n++, x })
      }
      return rows
    }

    const hunk = "@@ -895,8 +895,9 @@\n old line\n+added line\n-removed line\n context line"
    const rows = parseDiff(hunk)
    expect(rows[0]).toMatchObject({ t: "h", x: "@@ -895,8 +895,9 @@" })
    expect(rows[1]).toMatchObject({ t: "c", o: 895, n: 895, x: "old line" })
    expect(rows[2]).toMatchObject({ t: "a", n: 896, x: "added line" })
    expect(rows[3]).toMatchObject({ t: "d", o: 896, x: "removed line" })
    expect(rows[4]).toMatchObject({ t: "c", o: 897, n: 897, x: "context line" })
  })

  test("copy buttons match number of output blocks", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    const codeCopies = count(doc, 'class="copy-btn"')
    const outputBlocks = count(doc, '<pre class="output"')
    expect(codeCopies).toBe(outputBlocks)
    expect(outputBlocks).toBeGreaterThan(0)
  })

  test("honours explicit theme via data-theme-initial", async () => {
    const conv = await loadConversation((shortFixture as any).session, (shortFixture as any).messages, { redact: true })
    const dark = await renderDocument(conv, { theme: "dark" }, "/tmp/proj")
    const light = await renderDocument(conv, { theme: "light" }, "/tmp/proj")
    const auto = await renderDocument(conv, { theme: "auto" }, "/tmp/proj")
    expect(dark).toContain('data-theme-initial="dark"')
    expect(light).toContain('data-theme-initial="light"')
    expect(auto).not.toContain("data-theme-initial=")
  })

  test("edit tool rendered as diff card", async () => {
    const conv = await loadConversation((editFixture as any).session, (editFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")

    expect(doc).toContain('<details class="toolcard"')
    expect(doc).toContain(".edit-diff")
    expect(doc).toContain("@@ -895,8 +895,9 @@")
    expect(doc).not.toContain("script>alert(")
    expect(doc).not.toContain("<script>alert")
    expect(doc).not.toContain(">Input</div>")
    expect(doc).toContain('<span class="tool-status completed">completed</span>')
    expect(doc).toContain("TrackingController.php")
  })

  test("edit and write diff cards collapsed by default", async () => {
    const editConv = await loadConversation((editFixture as any).session, (editFixture as any).messages, { redact: true })
    const writeConv = await loadConversation((writeFixture as any).session, (writeFixture as any).messages, { redact: true })
    const [editDoc, writeDoc] = await Promise.all([
      renderDocument(editConv, {}, "/tmp/proj"),
      renderDocument(writeConv, {}, "/tmp/proj"),
    ])
    expect(count(editDoc, '<details class="toolcard"')).toBeGreaterThanOrEqual(1)
    expect(count(writeDoc, '<details class="toolcard"')).toBeGreaterThanOrEqual(1)
    expect(editDoc).toContain(".edit-diff")
    expect(writeDoc).toContain(".edit-diff")
  })

  test("write tool rendered as all-lines-added diff, no raw input dump", async () => {
    const conv = await loadConversation((writeFixture as any).session, (writeFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")

    expect(doc).toContain('<details class="toolcard"')
    expect(doc).toContain("@@ -0,0 +1,4 @@")
    expect(doc).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    expect(doc).not.toContain(">Input</div>")
    expect(doc).not.toContain("<script>alert(1)")
  })

  test("redaction banner present when values were hidden", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).toContain('class="redact-banner"')
    expect(doc).toContain("values hidden from this export")

    const raw = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: false })
    const docRaw = await renderDocument(raw, { redact: false }, "/tmp/proj")
    expect(docRaw).not.toContain('class="redact-banner"')
  })

  test("self-export session renders without the /export-html invocation", async () => {
    const conv = await loadConversation((selfExportFixture as any).session, (selfExportFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).toContain("Normal question about the layout.")
    expect(doc).toContain("The header uses flexbox")
    expect(doc).not.toContain("HTML export complete")
    expect(doc).not.toContain("offline-portable HTML report")
    expect(doc).not.toContain("self-export-exclusion-1700003005.html")
  })
})

describe("new template structure", () => {
  test("single-column layout with wrap + chat + turns", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).toContain('<div class="wrap">')
    expect(doc).toContain('<header class="chat-header">')
    expect(doc).toContain('<main class="chat">')
    expect(doc).toContain('<footer class="chat-footer">')
    // no rail/sidebar
    expect(doc).not.toContain("class=\"rail\"")
    expect(doc).not.toContain("id=\"rail\"")
  })

  test("turns are div.turn with turn-user / turn-assistant classes", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).toContain('<div class="turn turn-user"')
    expect(doc).toContain('<div class="turn turn-assistant"')
    expect(doc).not.toContain('<article class="turn"')
  })

  test("markdown rendered in div.markdown inside turns", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).toContain('class="markdown"')
    expect(doc).not.toContain('class="say markdown"')
    expect(doc).toContain("Build auth")
    expect(doc).toContain("Add login to the API.")
  })

  test("tools rendered as details.toolcard with tool-name + tool-status", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(count(doc, '<details class="toolcard"')).toBe(3)
    expect(doc).toContain('<span class="tool-name">')
    expect(doc).toContain('<span class="tool-status')
    expect(doc).toContain("completed")
    expect(doc).toContain("error")
  })

  test("diff rendered as edit-diff inside toolcard", async () => {
    const conv = await loadConversation((editFixture as any).session, (editFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).toContain(".edit-diff")
    expect(doc).toContain("@@ -895,8 +895,9 @@")
    expect(doc).toContain("TrackingController.php")
  })

  test("write tool renders all-lines-added diff", async () => {
    const conv = await loadConversation((writeFixture as any).session, (writeFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).toContain("@@ -0,0 +1,4 @@")
    expect(doc).toContain(".edit-diff")
    expect(doc).toContain("track.js")
  })

  test("no filter checkboxes / data-f attributes", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).not.toContain('data-f="think"')
    expect(doc).not.toContain('data-f="tool"')
    expect(doc).not.toContain('data-f="diff"')
    expect(doc).not.toContain('data-f="term"')
  })

  test("no outline / data-ev attributes on turns", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true, includeReasoning: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).not.toContain('data-ev=')
    expect(doc).not.toContain('<ul class="ol"')
  })

  test("no search / keys-wrap / files sidebar", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).not.toContain('class="keys-wrap"')
    expect(doc).not.toContain('class="files')
    expect(doc).not.toContain("type=search")
  })

  test("CSS uses --bg for markdown pre background (not --panel)", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).toContain("--bg:")
    expect(doc).not.toContain("--panel:")
    expect(doc).toMatch(/\.codewrap\s*pre\s*\{/)
    expect(doc).toContain("overflow-x:auto")
  })

  test("no client.js asset dependency — runtime is embedded inline", async () => {
    const conv = await loadConversation((basicFixture as any).session, (basicFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    const script = doc.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ""
    // inline runtime carries theme + copy logic (not loaded from assets/client.js)
    expect(script).toContain("applyTheme")
    expect(script).toContain("localStorage")
    expect(script).toContain("navigator.clipboard")
    expect(script).toContain("copy-btn")
  })
})

describe("round-trip smoke", () => {
  test("short session renders and stays script-clean", async () => {
    const conv: Conversation = await loadConversation((shortFixture as any).session, (shortFixture as any).messages, { redact: true })
    const doc = await renderDocument(conv, {}, "/tmp/proj")
    expect(doc).toContain("Quick question")
    expect(doc).toContain("What is 2+2?")
    expect(count(doc, "<script>")).toBe(1)
    expect(doc).not.toContain("</script> inline") // inline-code script tag stays escaped
  })
})

import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import * as path from "node:path"
import mod, { expandHome, exportCurrentSessionV2, parseExportArgs, resolveSessionMessages } from "../plugins/export-session.ts"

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

  test("rejects an unknown theme", () => {
    expect(() => parseExportArgs("--theme neon")).toThrow(/Invalid theme/)
  })

  test("parses boolean flags", () => {
    expect(parseExportArgs("--include-reasoning")).toEqual({ includeReasoning: true })
    expect(parseExportArgs("--no-include-files")).toEqual({ includeFiles: false })
    expect(parseExportArgs("--no-redact")).toEqual({ redact: false })
  })

  test("parses --open and --no-open", () => {
    expect(parseExportArgs("--open")).toEqual({ open: true })
    expect(parseExportArgs("--no-open")).toEqual({ open: false })
  })

  test("rejects a value on --open", () => {
    expect(() => parseExportArgs("--open=1")).toThrow(/does not take a value/)
  })

  test("parses quoted and equals-form titles", () => {
    expect(parseExportArgs('--title "My Report"')).toEqual({ title: "My Report" })
    expect(parseExportArgs("--title='My Report'")).toEqual({ title: "My Report" })
    expect(parseExportArgs('--title="My Report"')).toEqual({ title: "My Report" })
  })

  test("parses several options together", () => {
    expect(parseExportArgs('--theme dark --no-redact --title "Demo Run" --output out.html')).toEqual({
      theme: "dark",
      redact: false,
      title: "Demo Run",
      output: "out.html",
    })
  })

  test("rejects unknown options", () => {
    expect(() => parseExportArgs("--wat")).toThrow(/Unknown option/)
  })

  test("rejects a missing value", () => {
    expect(() => parseExportArgs("--title")).toThrow(/requires a value/)
  })

  test("rejects a following flag as a value", () => {
    expect(() => parseExportArgs("--title --no-redact")).toThrow(/requires a value/)
    expect(() => parseExportArgs("--output --wat")).toThrow(/requires a value/)
    expect(() => parseExportArgs("--title --theme dark")).toThrow(/requires a value/)
  })

  test("allows a literal value starting with dashes via equals", () => {
    expect(parseExportArgs("--title=--literal")).toEqual({ title: "--literal" })
  })

  test("rejects empty values", () => {
    expect(() => parseExportArgs("--output=")).toThrow(/requires a value/)
    expect(() => parseExportArgs("--title=")).toThrow(/requires a value/)
    expect(() => parseExportArgs("--theme=")).toThrow(/requires a value/)
  })

  test("rejects bare arguments", () => {
    expect(() => parseExportArgs("hello")).toThrow(/Unexpected argument/)
  })
})

async function withCtx(
  fn: (added: { tools: any[]; commands: any[] }, calls: { prompt: number; synthetic: number }, dir: string) => Promise<void>,
) {
  const dir = await mkdtemp(path.join(tmpdir(), "export-session-"))
  const added = { tools: [] as any[], commands: [] as any[] }
  const calls = { prompt: 0, synthetic: 0 }
  const ctx: any = {
    location: { directory: dir },
    session: {
      get: async () => ({
        id: "ses_demo",
        title: "Demo Session",
        directory: dir,
        model: JSON.stringify({ id: "test-model", providerID: "test-provider" }),
        agent: "build",
        time: { created: 1700000000000, updated: 1700000010000 },
        tokens: { input: 10, output: 20, reasoning: 0 },
        cost: 0,
      }),
      context: async () => [
        {
          info: { role: "user", time: { created: 1700000000000 } },
          parts: [{ type: "text", text: "Hello from the test session" }],
        },
      ],
      prompt: async () => {
        calls.prompt++
      },
      synthetic: async () => {
        calls.synthetic++
      },
    },
    tool: { transform: async (transform: any) => transform({ add: (tool: any) => added.tools.push(tool) }) },
    command: { transform: async (transform: any) => transform({ add: (command: any) => added.commands.push(command) }) },
  }
  try {
    await (mod as any).setup(ctx)
    await fn(added, calls, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe("expandHome", () => {
  test("expands a leading tilde", () => {
    expect(expandHome("~/Desktop/report.html", "/Users/test")).toBe("/Users/test/Desktop/report.html")
    expect(expandHome("~", "/Users/test")).toBe("/Users/test")
    expect(expandHome("/tmp/report.html", "/Users/test")).toBe("/tmp/report.html")
  })
})

describe("export-session command", () => {
  test("setup registers export_session tool via ctx.tool.transform", async () => {
    await withCtx(async (added) => {
      expect(added.tools.map((tool) => tool.name)).toContain("export_session")
      expect(added.commands.map((command) => command.name)).toContain("export-session")
    })
  })

  test("execute writes the report without prompting or synthesizing", async () => {
    await withCtx(async (added, calls, dir) => {
      const command = added.commands.find((entry) => entry.name === "export-session")
      await command.execute({ sessionID: "ses_demo", prompt: { text: "--no-open" }, delivery: "queue" })

      const files = await readdir(path.join(dir, "exports"))
      const reports = files.filter((file) => file.endsWith(".html"))
      expect(reports).toHaveLength(1)
      const html = await readFile(path.join(dir, "exports", reports[0]), "utf-8")
      expect(html).toContain("Hello from the test session")

      const status = JSON.parse(await readFile(path.join(dir, "exports", ".export-session.json"), "utf-8"))
      expect(status.status).toBe("done")
      expect(status.file).toBe(path.join(dir, "exports", reports[0]))
      expect(calls).toEqual({ prompt: 0, synthetic: 0 })
    })
  })

  test("execute honors --theme and --title", async () => {
    await withCtx(async (added, _calls, dir) => {
      const command = added.commands.find((entry) => entry.name === "export-session")
      await command.execute({
        sessionID: "ses_demo",
        prompt: { text: '--theme dark --title "Demo Report" --no-open' },
        delivery: "queue",
      })

      const files = await readdir(path.join(dir, "exports"))
      const report = files.find((file) => file.endsWith(".html"))
      const html = await readFile(path.join(dir, "exports", report!), "utf-8")
      expect(html).toContain('data-theme-initial="dark"')
      expect(html).toContain("<title>Demo Report")
    })
  })

  test("execute writes into an existing output directory", async () => {
    await withCtx(async (added, _calls, dir) => {
      const output = path.join(dir, "reports")
      await mkdir(output, { recursive: true })
      const command = added.commands.find((entry) => entry.name === "export-session")
      await command.execute({
        sessionID: "ses_demo",
        prompt: { text: `--output "${output}" --no-open` },
        delivery: "queue",
      })

      const reports = (await readdir(output)).filter((file) => file.endsWith(".html"))
      expect(reports).toHaveLength(1)
      const html = await readFile(path.join(output, reports[0]), "utf-8")
      expect(html).toContain("Hello from the test session")
    })
  })

  test("execute creates a missing output directory", async () => {
    await withCtx(async (added, _calls, dir) => {
      const output = path.join(dir, "reports-new")
      const command = added.commands.find((entry) => entry.name === "export-session")
      await command.execute({
        sessionID: "ses_demo",
        prompt: { text: `--output "${output}" --no-open` },
        delivery: "queue",
      })

      const reports = (await readdir(output)).filter((file) => file.endsWith(".html"))
      expect(reports).toHaveLength(1)
      const html = await readFile(path.join(output, reports[0]), "utf-8")
      expect(html).toContain("Hello from the test session")
    })
  })

  test("execute treats a trailing slash as a directory", async () => {
    await withCtx(async (added, _calls, dir) => {
      const output = path.join(dir, "reports-slash")
      const command = added.commands.find((entry) => entry.name === "export-session")
      await command.execute({
        sessionID: "ses_demo",
        prompt: { text: `--output "${output}/" --no-open` },
        delivery: "queue",
      })

      const reports = (await readdir(output)).filter((file) => file.endsWith(".html"))
      expect(reports).toHaveLength(1)
    })
  })

  test("execute still writes a .html file path", async () => {
    await withCtx(async (added, _calls, dir) => {
      const output = path.join(dir, "nested", "custom.html")
      const command = added.commands.find((entry) => entry.name === "export-session")
      await command.execute({
        sessionID: "ses_demo",
        prompt: { text: `--output "${output}" --no-open` },
        delivery: "queue",
      })

      const html = await readFile(output, "utf-8")
      expect(html).toContain("Hello from the test session")
    })
  })

  test("execute rejects an unknown option and writes no report", async () => {
    await withCtx(async (added, _calls, dir) => {
      const command = added.commands.find((entry) => entry.name === "export-session")
      await expect(
        command.execute({ sessionID: "ses_demo", prompt: { text: "--wat" }, delivery: "queue" }),
      ).rejects.toThrow(/Unknown option/)

      const files = await readdir(path.join(dir, "exports")).catch(() => [] as string[])
      expect(files.filter((file) => file.endsWith(".html"))).toEqual([])
      const status = JSON.parse(await readFile(path.join(dir, "exports", ".export-session.json"), "utf-8"))
      expect(status.status).toBe("error")
      expect(status.message).toMatch(/Unknown option/)
    })
  })
})

describe("session history after compaction", () => {
  const compaction = { type: "compaction", summary: "old context" }
  const full = [
    { info: { role: "user", time: { created: 1 } }, parts: [{ type: "text", text: "old user message" }] },
    { info: { role: "assistant", time: { created: 2 } }, parts: [{ type: "text", text: "old assistant message" }] },
  ]

  test("uses the full history when the active context contains a compaction", async () => {
    const ctx = { session: { context: async () => [compaction] } }
    const messages = await resolveSessionMessages(ctx, "ses_demo", async () => full)
    expect(messages).toBe(full)
  })

  test("uses the full history when a compaction is followed by new messages", async () => {
    const ctx = { session: { context: async () => [compaction, { type: "user", text: "after" }] } }
    const messages = await resolveSessionMessages(ctx, "ses_demo", async () => full)
    expect(messages).toBe(full)
  })

  test("keeps the active context when it is not compacted", async () => {
    const context = [{ type: "user", text: "hello" }]
    let called = false
    const ctx = { session: { context: async () => context } }
    const messages = await resolveSessionMessages(ctx, "ses_demo", async () => {
      called = true
      return full
    })
    expect(messages).toBe(context)
    expect(called).toBe(false)
  })

  test("reports an error instead of exporting an empty compacted transcript", async () => {
    const ctx = { session: { context: async () => [compaction] } }
    await expect(
      resolveSessionMessages(ctx, "ses_demo", async () => {
        throw new Error("offline")
      }),
    ).rejects.toThrow(/full session transcript/)
  })

  test("exports the full transcript when the active context is compacted", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "export-session-"))
    const ctx: any = {
      location: { directory: dir },
      session: {
        get: async () => ({
          id: "ses_demo",
          title: "Compacted Session",
          directory: dir,
          model: JSON.stringify({ id: "test-model", providerID: "test-provider" }),
          agent: "build",
          time: { created: 1, updated: 2 },
          tokens: { input: 10, output: 20, reasoning: 0 },
          cost: 0,
        }),
        context: async () => [compaction],
      },
    }
    try {
      const { conversation } = await exportCurrentSessionV2(ctx, "ses_demo", {}, undefined, async () => full)
      expect(conversation.stats.messages).toBe(2)
      const files = await readdir(path.join(dir, "exports"))
      const html = await readFile(path.join(dir, "exports", files[0]), "utf-8")
      expect(html).toContain("old user message")
      expect(html).toContain("old assistant message")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe("export-session plugin V2 shape", () => {
  test("default export has id and setup", () => {
    expect((mod as any)?.id).toBe("export-session")
    expect(typeof (mod as any)?.setup).toBe("function")
  })

  test("setup registers export_session tool via ctx.tool.transform", async () => {
    let editor: any = null
    const added: any[] = []
    const ctx: any = {
      location: { directory: "/tmp/proj" },
      session: { get: async () => ({}), context: async () => [] },
      tool: {
        transform: async (fn: any) => {
          editor = {
            add: (t: any) => added.push(t),
            list: () => [],
            get: () => undefined,
            update: () => {},
            remove: () => {},
            namespace: () => {},
          }
          fn(editor)
        },
      },
      command: {
        transform: async (fn: any) => fn({ add: () => {} }),
      },
    }
    await (mod as any).setup(ctx)
    const tool = added.find((t) => t.name === "export_session")
    expect(tool).toBeDefined()
    expect(tool.description).toContain("HTML")
    expect(tool.input?.type).toBe("object")
    // Old export_html tool should NOT be registered
    const legacy = added.find((t) => t.name === "export_html")
    expect(legacy).toBeUndefined()
  })
})