import { Plugin } from "@opencode/plugin"
import * as path from "node:path"
import { promises as fs, readFileSync, statSync } from "node:fs"
import { openReport } from "./open-report"

/* ============================================================================
 * export_session: export the current opencode conversation to a single, portable,
 * offline-friendly HTML file (all CSS/JS/theme inline, local images embedded).
 *
 * Sections:
 *   1. types
 *   2. helpers (slugify, time, escape, entities, model parse, file io)
 *   3. redaction (ON by default)
 *   4. markdown -> sanitized HTML -> highlight pass
 *   5. session loading + normalization
 *   6. renderer + HTML template (CSS/JS inline)
 *   7. tool registration
 *   8. plugin export
 * ==========================================================================*/

/* ------------------------------- 1. types ------------------------------- */

export type ExportOptions = {
  output?: string
  theme?: "auto" | "light" | "dark"
  includeReasoning?: boolean
  includeFiles?: boolean
  redact?: boolean
  title?: string
  open?: boolean
  format?: string
}

type SessionMeta = {
  id: string
  title: string
  model: { id: string; providerID: string; variant?: string } | null
  agent?: string
  directory: string
  created: number
  updated: number
  tokens: { input: number; output: number; reasoning: number }
  cost: number
}

type FileRender = { kind: "file"; mime?: string; filename?: string; dataUri?: string; url?: string }

type ToolRender = {
  kind: "tool"
  tool: string
  title?: string
  status: string
  input: string
  output?: string
  error?: string
  start?: number
  end?: number
  attachments: FileRender[]
  diff?: string
  filePath?: string
  content?: string
  additions?: number
  deletions?: number
  rawInput?: string
  rawOutput?: string
  rawDiff?: string
}

type ItemRender =
  | { kind: "text"; role: string; html: string; rawText?: string }
  | { kind: "reasoning"; html: string; rawText?: string }
  | ToolRender
  | { kind: "file"; mime?: string; filename?: string; dataUri?: string; url?: string }
  | { kind: "annotation"; text: string }

type RenderMessage = {
  role: string
  providerID?: string
  modelID?: string
  created: number
  completed?: number
  finish?: string
  error?: string
  items: ItemRender[]
}

export type Conversation = {
  meta: SessionMeta
  messages: RenderMessage[]
  stats: { messages: number; tools: number; errors: number; reasoning: number; redactions: number }
}

/* ----------------------------- 2. helpers ------------------------------- */

export function slugify(s: string): string {
  const slug = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
  return slug || "session"
}

function tokenizeArgs(text: string): string[] {
  const tokens: string[] = []
  let current = ""
  let quote: '"' | "'" | null = null
  let started = false

  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      started = true
      continue
    }
    if (/\s/.test(ch)) {
      if (started) {
        tokens.push(current)
        current = ""
        started = false
      }
      continue
    }
    current += ch
    started = true
  }

  if (quote) throw new Error("Unterminated quote in arguments")
  if (started) tokens.push(current)
  return tokens
}

export function parseExportArgs(text: string): ExportOptions {
  const opts: ExportOptions = {}
  const tokens = tokenizeArgs(text)

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!token.startsWith("--")) throw new Error(`Unexpected argument: ${token}`)

    const eq = token.indexOf("=")
    const name = eq >= 0 ? token.slice(0, eq) : token
    const inline = eq >= 0 ? token.slice(eq + 1) : undefined

    const readValue = () => {
      if (inline !== undefined) {
        if (inline === "") throw new Error(`Option ${name} requires a value`)
        return inline
      }
      const next = tokens[++i]
      if (next === undefined || next.startsWith("--")) throw new Error(`Option ${name} requires a value`)
      return next
    }
    const noValue = () => {
      if (inline !== undefined) throw new Error(`Option ${name} does not take a value`)
    }

    switch (name) {
      case "--output":
        opts.output = readValue()
        break
      case "--theme": {
        const value = readValue()
        if (value !== "dark" && value !== "light" && value !== "auto") {
          throw new Error(`Invalid theme: ${value}`)
        }
        opts.theme = value
        break
      }
      case "--include-reasoning":
        noValue()
        opts.includeReasoning = true
        break
      case "--no-include-reasoning":
        noValue()
        opts.includeReasoning = false
        break
      case "--no-include-files":
        noValue()
        opts.includeFiles = false
        break
      case "--no-redact":
        noValue()
        opts.redact = false
        break
      case "--open":
        noValue()
        opts.open = true
        break
      case "--no-open":
        noValue()
        opts.open = false
        break
      case "--title":
        opts.title = readValue()
        break
      case "--format": {
        const value = readValue()
        const formats = value.split(",").map(f => f.trim()).filter(Boolean)
        const validFormats = ["json", "md", "html"]
        for (const f of formats) {
          if (!validFormats.includes(f)) {
            throw new Error(`Invalid format: ${f}. Valid formats: ${validFormats.join(", ")}`)
          }
        }
        opts.format = formats.join(",")
        break
      }
      default:
        throw new Error(`Unknown option: ${name}`)
    }
  }

  return opts
}

function stamp(): string {
  const d = new Date()
  const p = (n: number, l = 2) => String(n).padStart(l, "0")
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function localTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString()
  } catch {
    return String(ts)
  }
}

function formatDur(ms: number): string {
  if (!isFinite(ms) || ms < 0) return "-"
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m`
}

function formatTokens(n?: number): string {
  return n && Number.isFinite(n) && n > 0 ? n.toLocaleString("en-US") : "0"
}

function formatCost(c?: number): string {
  if (!c || !isFinite(c) || c <= 0) return "-"
  return `$${c < 0.01 ? c.toFixed(4) : c.toFixed(2)}`
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  hellip: "\u2026",
  mdash: "\u2014",
  ndash: "\u2013",
  ldquo: "\u201c",
  rdquo: "\u201d",
  lsquo: "\u2018",
  rsquo: "\u2019",
}

function entityDecode(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, ent: string) => {
    if (ent.startsWith("#x") || ent.startsWith("#X")) {
      const code = parseInt(ent.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : m
    }
    if (ent.startsWith("#")) {
      const code = parseInt(ent.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : m
    }
    return NAMED_ENTITIES[ent.toLowerCase()] ?? m
  })
}

function parseModel(raw: unknown): SessionMeta["model"] {
  if (!raw) return null
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as SessionMeta["model"]
    } catch {
      return null
    }
  }
  if (typeof raw === "object") {
    const o = raw as { id?: unknown; providerID?: unknown; variant?: unknown }
    if (!o.id || !o.providerID) return null
    return { id: String(o.id), providerID: String(o.providerID), variant: o.variant ? String(o.variant) : undefined }
  }
  return null
}

/** Call a client.session method, adapting to both the v1 (options+path) and v2 (parameters, options) SDK shapes. */
export async function sessionFetch<T>(client: any, name: "get" | "messages", sessionID: string): Promise<T> {
  const fn: any = client.session?.[name]
  if (typeof fn !== "function") throw new Error(`client.session.${name} is not a function`)
  let res: any
  if (fn.length >= 2) {
    res = await fn.call(client.session, { sessionID }, { throwOnError: true })
  } else {
    res = await fn.call(client.session, { id: sessionID, path: { id: sessionID }, throwOnError: true })
  }
  if (res && typeof res === "object" && "data" in res) return res.data as T
  return res as T
}

/* ------------------------------ 3. redaction ----------------------------- */

type RedactRule = { re: RegExp; label: string; toolOnly?: boolean }

const REDACT_RULES: RedactRule[] = [
  { re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, label: "private key" },
  { re: /\bsk-[A-Za-z0-9_-]{20,}\b/g, label: "api key" },
  { re: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/g, label: "bearer token" },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, label: "github token" },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, label: "aws access key" },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/g, label: "gcp api key" },
  { re: /\{env:[^}]+\}|\{file:[^}]+\}/g, label: "secret reference" },
  {
    re: /\b(api[_-]?key|token|secret|password|passwd|auth[_-]?token|access[_-]?key)["']?\s*[:=]\s*["']?([A-Za-z0-9_\-./+]{12,})/gi,
    label: "credential",
  },
  { re: /\b(?:0x)?[0-9a-f]{40,}\b/g, label: "long string", toolOnly: true },
  { re: /\b[A-Za-z0-9+/=]{44,}\b/g, label: "long string", toolOnly: true },
]

export function applyRedaction(text: string, scope: "all" | "tool"): { text: string; count: number } {
  let count = 0
  let out = typeof text === "string" ? text : text == null ? "" : String(text)
  for (const rule of REDACT_RULES) {
    if (rule.toolOnly && scope === "all") continue
    out = out.replace(rule.re, () => {
      count++
      return `[REDACTED: ${rule.label}]`
    })
  }
  return { text: out, count }
}

/* ---------------------- 4. markdown -> sanitized HTML -------------------- */

const SANITIZE_OPTIONS = {
  allowedTags: [
    "p", "br", "h1", "h2", "h3", "h4", "h5", "h6",
    "ul", "ol", "li", "blockquote", "pre", "code",
    "strong", "em", "del", "a", "img", "hr",
    "table", "thead", "tbody", "tr", "th", "td", "input",
  ],
  allowedAttributes: {
    a: ["href", "title", "name"],
    img: ["src", "alt", "title"],
    code: ["class"],
    pre: ["class"],
    th: ["align"],
    td: ["align"],
    input: ["type", "checked", "disabled"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: { img: ["data", "http", "https"] },
  disallowedTagsMode: "discard",
} as const

export async function markdownToHtml(text: string): Promise<string> {
  const mod = await import("marked")
  const api = ((mod as any).default ?? mod.marked) as any
  if (!api || typeof api.parse !== "function") throw new Error("marked: no parse export")
  const raw = api.parse(text, { gfm: true, breaks: false })
  const html = typeof raw === "string" ? raw : await raw
  const { default: sanitizeHtml } = await import("sanitize-html")
  const clean = sanitizeHtml(html, SANITIZE_OPTIONS as any)
  return highlightFencedHtml(clean)
}

let fencedCodeId = 0

async function highlightFencedHtml(html: string): Promise<string> {
  const mod = await import("highlight.js")
  const h = (mod.default ?? mod) as any
  const run = (code: string, lang?: string): string => {
    try {
      if (lang) return h.highlight(code, { language: lang.toLowerCase(), ignoreIllegals: true }).value as string
      return h.highlightAuto(code).value as string
    } catch {
      try {
        return h.highlightAuto(code).value as string
      } catch {
        return escapeHtml(code)
      }
    }
  }
  const wrap = (preHtml: string): string => {
    const id = `codeblock-${++fencedCodeId}`
    const withId = preHtml.replace(/^<pre/, `<pre id="${id}"`)
    return `<div class="codewrap"><button class="copy-btn" type="button" data-target="${id}">Copy</button>${withId}</div>`
  }
  let out = html.replace(/(<pre><code class="language-)([^"]+)(">)([\s\S]*?)(<\/code><\/pre>)/g, (_m, open, lang, mid, inner, close) => {
    return wrap(`${open}${lang} hljs${mid}${run(entityDecode(inner), lang)}${close}`)
  })
  out = out.replace(/(<pre><code>)([\s\S]*?)(<\/code><\/pre>)/g, (_m, open, inner, close) => {
    return wrap(`${open}${run(entityDecode(inner))}${close}`)
  })
  return out
}

/** Highlight arbitrary tool output (plain text, never markdown). */
async function highlightPlainAsync(text: string): Promise<string> {
  if (text.length > 200_000) return escapeHtml(text)
  try {
    const mod = await import("highlight.js")
    const h = (mod.default ?? mod) as any
    const r = h.highlightAuto(text)
    return (r.value as string) || escapeHtml(text)
  } catch {
    return escapeHtml(text)
  }
}

/* --------------------- 5. session loading + normalization ---------------- */

function rawText(value: unknown): string {
  return String(value ?? "")
}

const EXPORT_TOOL_NAMES = ["export_session", "export_html"]
const EXPORT_BASE_MARKERS = ["offline-portable HTML report"]
const EXPORT_TOOL_MARKERS = ["`export_html`", "`export_session`"]

/** True when a user text part is our own /export-html slash-command prompt. */
export function isExportHtmlPrompt(text: string, role?: string): boolean {
  if (role === "assistant") return false
  const hasBase = EXPORT_BASE_MARKERS.every((m) => text.includes(m))
  const hasTool = EXPORT_TOOL_MARKERS.some((m) => text.includes(m))
  return hasBase && hasTool
}

export async function loadConversation(
  session: any,
  messages: Array<{ info?: any; parts?: any[] }>,
  opts: ExportOptions,
  abort?: AbortSignal,
): Promise<Conversation> {
  const meta: SessionMeta = {
    id: session.id,
    title: opts.title && opts.title.trim() ? opts.title : session.title || "Untitled session",
    model: parseModel(session.model),
    agent: session.agent || undefined,
    directory: session.directory || "",
    created: session.time?.created ?? Date.now(),
    updated: session.time?.updated ?? Date.now(),
    tokens: {
      input: session.tokens?.input ?? 0,
      output: session.tokens?.output ?? 0,
      reasoning: session.tokens?.reasoning ?? 0,
    },
    cost: session.cost ?? 0,
  }

  const redact = opts.redact !== false
  const out: RenderMessage[] = []
  let statTools = 0
  let statErrors = 0
  let statReasoning = 0
  let redactions = 0

  for (const m of messages) {
    const info = m.info ?? m
    const parts = m.parts ?? []
    const items: ItemRender[] = []

    const isExportTurn = parts.some((p) => p && p.type === "tool" && EXPORT_TOOL_NAMES.includes(p.tool))

    for (const part of parts) {
      const t = part?.type
      if (t === "step-start") continue

      if (t === "tool") {
        if (EXPORT_TOOL_NAMES.includes(part.tool)) continue
        const st = part.state ?? {}
        const status = st.status || "pending"
        const inputRaw = st.input
        const inputText =
          typeof inputRaw === "string"
            ? rawText(inputRaw)
            : inputRaw && typeof inputRaw === "object" && typeof (inputRaw as any).command === "string"
              ? rawText((inputRaw as any).command)
              : JSON.stringify(inputRaw ?? {}, null, 2)
        const metaFiles = (st.metadata as any)?.files
        const fileEntries: any[] = Array.isArray(metaFiles) ? metaFiles : []
        const patchTexts = fileEntries
          .map((f) => (typeof f?.patch === "string" ? String(f.patch) : ""))
          .filter(Boolean)
        const diff =
          typeof (st.metadata as any)?.diff === "string"
            ? String((st.metadata as any).diff)
            : patchTexts.length
              ? patchTexts.join("\n")
              : typeof st.diff === "string"
                ? String(st.diff)
                : undefined
        const firstFile = fileEntries[0]
        const filePath =
          inputRaw && typeof inputRaw === "object" && typeof (inputRaw as any).path === "string"
            ? String((inputRaw as any).path)
            : inputRaw && typeof inputRaw === "object" && typeof (inputRaw as any).filePath === "string"
              ? String((inputRaw as any).filePath)
              : typeof (st.metadata as any)?.filepath === "string"
                ? String((st.metadata as any).filepath)
                : typeof firstFile?.file === "string"
                  ? String(firstFile.file)
                  : undefined
        const filediff = (st.metadata as any)?.filediff
        const sumField = (field: "additions" | "deletions"): number | undefined => {
          const total = fileEntries.reduce(
            (n, f) => n + (typeof f?.[field] === "number" ? (f[field] as number) : 0),
            0,
          )
          return total || undefined
        }
        const additions =
          typeof filediff?.additions === "number" ? (filediff.additions as number) : sumField("additions")
        const deletions =
          typeof filediff?.deletions === "number" ? (filediff.deletions as number) : sumField("deletions")
        const content =
          inputRaw &&
          typeof inputRaw === "object" &&
          part.tool === "write" &&
          typeof (inputRaw as any).content === "string"
            ? String((inputRaw as any).content)
            : undefined
        const inputForCard = content !== undefined && filePath ? filePath : inputText
        const redInput = redact ? applyRedaction(inputForCard, "tool") : { text: inputForCard, count: 0 }
        redactions += redInput.count

        let contentText: string | undefined
        if (content !== undefined) {
          const rc = redact ? applyRedaction(content, "tool") : { text: content, count: 0 }
          redactions += rc.count
          contentText = rc.text
        }

        let outputText: string | undefined
        if (status === "error") {
          outputText = rawText(st.error)
        } else if (st.output != null) {
          outputText = rawText(st.output)
        }
        if (outputText !== undefined) {
          const redOut = redact ? applyRedaction(outputText, "tool") : { text: outputText, count: 0 }
          redactions += redOut.count
          outputText = redOut.text
        }

        let diffText: string | undefined
        if (diff !== undefined) {
          const redDiff = redact ? applyRedaction(diff, "tool") : { text: diff, count: 0 }
          redactions += redDiff.count
          diffText = redDiff.text
        }

        const attachments: FileRender[] = (st.attachments || part.attachments || []).map((a: any) => ({
          kind: "file" as const,
          mime: a.mime || "application/octet-stream",
          filename: a.filename,
          url: a.url,
          dataUri: a.dataUri,
        }))
        if (status !== "pending") statTools++
        if (status === "error") statErrors++
        items.push({
          kind: "tool",
          tool: part.tool || "tool",
          title: st.title,
          status,
          input: redInput.text,
          rawInput: redInput.text,
          output: outputText,
          rawOutput: outputText,
          error: status === "error" ? outputText : undefined,
          start: st.time?.start,
          end: st.time?.end,
          attachments,
          diff: diffText,
          rawDiff: diffText,
          filePath,
          content: contentText,
          additions,
          deletions,
        })
      } else if (t === "reasoning") {
        statReasoning++
        if (opts.includeReasoning) {
          const rawReasoningText = rawText(part.text)
          const rt = redact ? applyRedaction(rawReasoningText, "all") : { text: rawReasoningText, count: 0 }
          redactions += rt.count
          items.push({ kind: "reasoning", html: await markdownToHtml(rt.text), rawText: rt.text })
        }
      } else if (t === "file" || t === "image") {
        items.push({
          kind: "file",
          mime: part.mime,
          filename: part.filename ?? part.name,
          url: part.url,
          dataUri: part.dataUri,
        })
      } else if (t === "text") {
        if (part.synthetic || part.ignored) continue
        const ttRaw = rawText(part.text)
        if (isExportHtmlPrompt(ttRaw, info.role)) continue
        const tt = redact ? applyRedaction(ttRaw, "all") : { text: ttRaw, count: 0 }
        redactions += tt.count
        items.push({ kind: "text", role: info.role || "assistant", html: await markdownToHtml(tt.text), rawText: tt.text })
      } else if (t === "step-finish") {
        if (isExportTurn) continue
        const tk = part.tokens ?? {}
        const line = [`step: ${formatTokens(tk.output)} out / ${formatTokens(tk.input)} in`]
        if (part.cost) line.push(formatCost(part.cost))
        items.push({ kind: "annotation", text: line.join(" · ") })
      } else {
        items.push({ kind: "annotation", text: t.replace(/-/g, " ") })
      }

      if (abort?.aborted) throw new DOMException("Export aborted", "AbortError")
    }

    if (items.length) {
      out.push({
        role: info.role || "assistant",
        providerID: info.providerID,
        modelID: info.modelID,
        created: info.time?.created ?? Date.now(),
        completed: info.time?.completed,
        finish: info.finish,
        error: info.error ? (typeof info.error === "string" ? info.error : info.error?.data?.message) : undefined,
        items,
      })
    }
  }

  return {
    meta,
    messages: out,
    stats: { messages: out.length, tools: statTools, errors: statErrors, reasoning: statReasoning, redactions },
  }
}

/* ----------------------- 6. renderer + HTML template ---------------------- */

const CSS = `
/* 1. TOKENS */
:root {
  --bg:#f2f4f7; --panel:#e8ecf1; --ink:#1c2430; --mute:#5d6b7c; --line:#d3dae4;
  --accent:#2f54d6; --think:#6a45e0; --tool:#4a6a8a; --diffc:#1f8a4c; --termc:#b7791f;
  --add-bg:#dcf2e3; --add-fg:#12502a; --del-bg:#fadfdf; --del-fg:#7a1b1b; --code:#e3e8ee;
  --serif:"Newsreader",Georgia,"Times New Roman",serif;
  --mono:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;
  box-sizing:border-box; padding-top:env(safe-area-inset-top,0px); padding-bottom:env(safe-area-inset-bottom,0px);
  color-scheme:light;
}
@media (prefers-color-scheme:dark){
  :root:not([data-theme="light"]){
    --bg:#0e141b; --panel:#131b24; --ink:#dbe3ee; --mute:#8696aa; --line:#233040;
    --accent:#86a2ff; --think:#a894ff; --tool:#8fb0d0; --diffc:#6fd69a; --termc:#f0b44c;
    --add-bg:#12301f; --add-fg:#8ee3a6; --del-bg:#3a1618; --del-fg:#f2a0a0; --code:#17212c; color-scheme:dark;
  }
}
:root[data-theme="dark"]{
  --bg:#0e141b; --panel:#131b24; --ink:#dbe3ee; --mute:#8696aa; --line:#233040;
  --accent:#86a2ff; --think:#a894ff; --tool:#8fb0d0; --diffc:#6fd69a; --termc:#f0b44c;
  --add-bg:#12301f; --add-fg:#8ee3a6; --del-bg:#3a1618; --del-fg:#f2a0a0; --code:#17212c; color-scheme:dark;
}
:root[data-theme="light"]{
  --bg:#f2f4f7; --panel:#e8ecf1; --ink:#1c2430; --mute:#5d6b7c; --line:#d3dae4;
  --accent:#2f54d6; --think:#6a45e0; --tool:#4a6a8a; --diffc:#1f8a4c; --termc:#b7791f;
  --add-bg:#dcf2e3; --add-fg:#12502a; --del-bg:#fadfdf; --del-fg:#7a1b1b; --code:#e3e8ee; color-scheme:light;
}
*{box-sizing:border-box}
html{height:100%;scroll-padding-top:4.5rem}
@media (prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
body{margin:0;min-height:100%;background:var(--bg);color:var(--ink);font:17px/1.6 var(--serif);display:grid;grid-template-columns:290px minmax(0,1fr)}
button,input{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}

/* 2. RAIL */
.rail{position:sticky;top:0;height:100vh;overflow:hidden;background:var(--panel);border-right:1px solid var(--line);padding:1.25rem 1rem;font:14px/1.45 var(--serif);display:flex;flex-direction:column}
.rail h1{font-size:1.1rem;line-height:1.3;margin:0 0 .25rem;overflow-wrap:anywhere}
.meta{color:var(--mute);font-size:13px;margin:0 0 1.2rem}
.rail h2{font:600 13px/1 var(--mono);color:var(--mute);margin:1.4rem 0 .5rem}
.rail ul,.rail ol{list-style:none;margin:0;padding:0}
.ol{flex:0 0 auto;max-height:28vh;overflow-y:auto;margin-bottom:.5rem;padding-right:.25rem;scrollbar-width:thin}
.files{flex:1 1 auto;min-height:7rem;overflow-y:auto;margin-top:.5rem;padding-right:.25rem;scrollbar-width:thin}
.keys-wrap{flex:0 0 auto;margin-top:auto;border-top:1px solid var(--line);padding-top:.4rem}
.lbl{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.lbl:hover{white-space:normal;-webkit-line-clamp:unset}
@media (max-height:520px){.rail{overflow:auto}} /* layar pendek: geser rail untuk sampai ke shortcut */
.ol button{display:block;width:100%;text-align:left;background:none;border:0;border-left:3px solid transparent;padding:.4rem .5rem;cursor:pointer;border-radius:0 6px 6px 0;font:inherit;color:inherit}
.ol button:hover{background:var(--line)}
.ol button[aria-current="true"]{border-left-color:var(--accent);background:var(--line)}
.ticks{display:flex;gap:3px;margin-top:.3rem}
.ticks i{width:14px;height:5px;border-radius:2px}
.t-think{background:var(--think)}.t-tool{background:var(--tool)}.t-diff{background:var(--diffc)}.t-term{background:var(--termc)}
.filters label{display:flex;align-items:center;gap:.5rem;padding:.15rem 0;cursor:pointer}
.files a{display:flex;justify-content:space-between;gap:.5rem;font:13px var(--mono);color:var(--ink);text-decoration:none;padding:.25rem .3rem;border-radius:4px}
.files a:hover{background:var(--line)}
.files .n{white-space:nowrap}.files a>span:first-child{min-width:0;overflow-wrap:anywhere}.ad{color:var(--diffc)}.dl{color:var(--del-fg)}
kbd{font:12px var(--mono);background:var(--bg);border:1px solid var(--line);border-bottom-width:2px;border-radius:4px;padding:0 .35rem}
.keys li{display:flex;justify-content:space-between;padding:.15rem 0}

/* 3. TOPBAR + TRANSCRIPT */
main{min-width:0;overflow-x:clip}
.top{position:sticky;top:0;z-index:5;display:flex;gap:.5rem;align-items:center;padding:.6rem 1.25rem;background:var(--bg);border-bottom:1px solid var(--line)}
.top input[type=search]{flex:1;min-width:0;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:.4rem .7rem;font:14px var(--mono);color:var(--ink)}
.btn{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:.35rem .7rem;font:13px var(--mono);cursor:pointer;white-space:nowrap;color:var(--ink)}
.btn[aria-pressed="true"]{border-color:var(--accent);color:var(--accent)}
#menu{display:none}
.doc{max-width:780px;margin:0 auto;padding:1.5rem 1.25rem 4rem}
.turn{padding:1.4rem 0;border-bottom:1px solid var(--line)}
.turn.dim{opacity:.25}
.user{background:var(--panel);border-radius:12px;padding:.8rem 1rem;margin:0 0 1rem;font-weight:600}
.user small{display:block;font:400 12px var(--mono);color:var(--mute);margin-bottom:.2rem}
.say{margin:.8rem 0}

/* reasoning */
details.think{margin:.8rem 0;border-left:3px solid var(--think);padding-left:.9rem;color:var(--mute)}
details.think summary{cursor:pointer;font:13px var(--mono);color:var(--think)}
details.think p,.details.think div{font-style:italic;margin:.5rem 0 0}

/* tool card */
.tool{border:1px solid var(--line);border-radius:10px;margin:1rem 0;overflow:hidden;background:var(--bg)}
.tool>header{display:flex;gap:.6rem;align-items:center;padding:.5rem .8rem;background:var(--panel);font:13px var(--mono);flex-wrap:wrap}
.tool>header b{color:var(--tool)}
.tool>header code{min-width:0;overflow-wrap:anywhere}
.tool>header .sp{flex:1}
.st{font:600 12px var(--mono);padding:.05rem .5rem;border-radius:99px;border:1px solid currentColor}
.st.ok{color:var(--diffc)}.st.fail{color:var(--del-fg)}
.view{display:flex;gap:2px}
.view .btn{padding:.05rem .5rem;font-size:12px}

/* diff */
.diffsrc{font:13px/1.55 var(--mono);background:var(--panel);padding:.8rem 1rem;margin:0;overflow-x:auto;white-space:pre}
.diffbox{overflow-x:auto;font:13px/1.55 var(--mono)}
.dw{display:grid;width:max-content;min-width:max(100%,var(--w,0px))}
.r{display:grid;grid-template-columns:3.2em 3.2em 1.6em 1fr}
.r i,.c i{font-style:normal;text-align:right;padding-right:.6em;color:var(--mute);user-select:none}
.r b{text-align:center;font-weight:400;user-select:none}
.r code{white-space:pre;font:inherit;padding-right:1em}
.r.a{background:var(--add-bg)}.r.a code,.r.a b{color:var(--add-fg)}
.r.d{background:var(--del-bg)}.r.d code,.r.d b{color:var(--del-fg)}
.r i,.c i{position:sticky;left:0;z-index:1;background:var(--bg)}
.r i:nth-child(2){left:3.2em}
.r b{position:sticky;left:6.4em;z-index:1;background:var(--bg)}
.r.a i,.r.a b,.c.a i{background:var(--add-bg)}
.r.d i,.r.d b,.c.d i{background:var(--del-bg)}
.c.e i{background:var(--code)}
.diffbox,.pane{container-type:inline-size}
.r.h{display:block;background:var(--code);color:var(--mute)}
.r.h>span{position:sticky;left:0;display:block;max-width:100cqw;padding:.15rem .8rem;overflow:hidden;text-overflow:ellipsis;white-space:pre}
.diffbox.split{overflow:visible}
.sp2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
.pane{overflow-x:auto;min-width:0}
.pane+.pane{border-left:1px solid var(--line)}
.c{display:grid;grid-template-columns:3.2em 1fr;min-height:1.55em}
.c.a{background:var(--add-bg);color:var(--add-fg)}.c.d{background:var(--del-bg);color:var(--del-fg)}.c.e{background:var(--code)}
.c code{white-space:pre;font:inherit;padding-right:1em}

/* terminal */
.term{margin:0;padding:.8rem 1rem;background:#0b1118;color:#cfd8e3;font:13px/1.55 var(--mono);overflow-x:auto;white-space:pre}
.term .p{color:#6fd69a}.term .g{color:#6fd69a}.term .r1{color:#ff7b7b}.term .y{color:#f0c060}.term .d{color:#6f7f93}.term .b{color:#7fb2ff}
.term .cmd{font-weight:600;color:#fff}

footer.sum{margin-top:2rem;font:13px var(--mono);color:var(--mute);text-align:center;padding:1rem}

/* markdown rendered elements */
.markdown{overflow-wrap:break-word}
.markdown pre,.user pre{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:.6rem .8rem;font:13px/1.5 var(--mono);overflow-x:auto}
.markdown code,.user code{font-family:var(--mono);font-size:0.9em}
.markdown blockquote{margin:0;padding-left:1rem;border-left:3px solid var(--line);color:var(--mute)}
.markdown table{display:block;max-width:100%;overflow-x:auto;border-collapse:collapse}
.markdown th,.markdown td{border:1px solid var(--line);padding:.4rem .6rem;text-align:left}
.markdown th{background:var(--panel)}
.markdown img,.user img{max-width:100%;height:auto;border-radius:6px;border:1px solid var(--line)}

/* redaction banner */
.redact-banner{background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--del-fg);padding:.8rem 1rem;border-radius:8px;margin-bottom:1.5rem;font-size:14px}

/* file attachments */
.file-row{margin:.5rem 0;font:13px var(--mono)}
.file-row img{max-width:100%;height:auto;border-radius:6px;border:1px solid var(--line)}

/* filter: class in body hides event types */
body.hide-think [data-ev=think],body.hide-tool [data-ev=tool],body.hide-diff [data-ev=diff],body.hide-term [data-ev=term]{display:none}

@media (max-width:860px){
  body{grid-template-columns:1fr}
  .rail{position:fixed;inset:0 auto 0 0;width:min(86vw,320px);z-index:20;transform:translateX(-100%);padding-top:calc(1.25rem + env(safe-area-inset-top,0px));transition:transform .2s ease}
  .rail.open{transform:none;box-shadow:0 0 0 100vmax rgba(0,0,0,.4)}
  #menu{display:inline-block}
}
@media (max-width:560px){
  .top{flex-wrap:wrap;padding:.6rem 1rem}
  .top input[type=search]{order:-1;width:100%;flex:1 1 100%;min-width:0}
  html{scroll-padding-top:calc(4.5rem + 4rem)}
}
`
const JS = readFileSync(new URL("./assets/client.js", import.meta.url), "utf8")

function themeSvg(): string {
  return `
    <span class="sun"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm0-10a.75.75 0 0 1 .75.75v2a.75.75 0 0 1-1.5 0v-2A.75.75 0 0 1 8 1Zm5.3 1.7a.75.75 0 0 1 0 1.06l-1.4 1.4a.748.748 0 0 1-1.06-1.06l1.4-1.4a.75.75 0 0 1 1.06 0ZM11 8a.75.75 0 0 1 .75-.75h2a.75.75 0 0 1 0 1.5h-2A.75.75 0 0 1 11 8ZM1.7 9.06a.75.75 0 0 1 0-1.06l1.4-1.4a.748.748 0 0 1 1.06 1.06l-1.4 1.4a.75.75 0 0 1-1.06 0Zm7.3 1.94a.75.75 0 0 1 .75.75v2a.75.75 0 0 1-1.5 0v-2A.75.75 0 0 1 9 11Zm-5.06-.19a.75.75 0 0 1 1.06 1.06l-1.4 1.4a.75.75 0 0 1-1.06-1.06l1.4-1.4ZM11.06 9.06a.75.75 0 0 1 1.06-1.06l1.4 1.4a.748.748 0 0 1-1.06 1.06l-1.4-1.4Z"/></svg></span>
    <span class="moon"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.6 1.9A7 7 0 1 1 6.7 8.7Zm.8 1.5a5.5 5.5 0 1 0 6.2 6.2A5.5 5.5 0 0 1 10.4 3.4Z"/></svg></span>`
}

function renderMeta(conv: Conversation, opts: ExportOptions): string {
  const { meta, stats } = conv
  const model = meta.model
    ? escapeHtml(`${meta.model.providerID}/${meta.model.id}`) + (meta.model.variant ? ` (${escapeHtml(meta.model.variant)})` : "")
    : "-"
  const durMs = meta.updated - meta.created
  const rows: Array<[string, string]> = [
    ["Model", model],
    ["Agent", meta.agent ? escapeHtml(meta.agent) : "-"],
    ["Directory", meta.directory ? `<code>${escapeHtml(meta.directory)}</code>` : "-"],
    ["Started", `<time data-ts="${meta.created}">${escapeHtml(localTime(meta.created))}</time>`],
    ["Duration", formatDur(durMs)],
    ["Messages", String(stats.messages)],
    ["Tools", String(stats.tools)],
    [
      "Tokens",
      `${formatTokens(meta.tokens.input)} in · ${formatTokens(meta.tokens.output)} out` +
        (meta.tokens.reasoning ? ` · ${formatTokens(meta.tokens.reasoning)} reasoning` : ""),
    ],
    ["Cost", formatCost(meta.cost)],
  ]
  let banner = ""
  if (stats.redactions > 0 && opts.redact !== false) {
    banner = `<div class="redact-banner"><strong>Redacted:</strong> ${stats.redactions} value${stats.redactions === 1 ? "" : "s"} hidden from this export. Re-export with <code>--no-redact</code> to include them.</div>`
  }
  return `
  <div class="chat-header-top">
    <div>
      <h1>${escapeHtml(meta.title)}</h1>
      <div class="sub">Session ${escapeHtml(meta.id)}</div>
    </div>
  </div>
  <dl class="meta-grid">${rows.map(([dt, dd]) => `<div><dt>${dt}</dt><dd>${dd}</dd></div>`).join("")}</dl>
  ${banner}`
}

async function fileToDataUri(url: string, cwd: string): Promise<string | undefined> {
  if (!url.startsWith("file://") && !url.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(url)) return undefined
  let p: string
  try {
    if (url.startsWith("file://")) p = new URL(url).pathname
    else p = url
    const stat = await fs.stat(p)
    if (stat.size > 2 * 1024 * 1024) return undefined
    const buf = await fs.readFile(p)
    const mimeMap: Record<string, string> = {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
    }
    const ext = (p.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase()
    const mt = mimeMap[ext] || "image/png"
    return `data:${mt};base64,${buf.toString("base64")}`
  } catch {
    return undefined
  }
}

async function renderFileItem(f: { kind: "file"; mime?: string; filename?: string; dataUri?: string; url?: string }, opts: ExportOptions, cwd: string): Promise<string> {
  const name = f.filename || f.url || "attachment"
  if (f.mime?.startsWith("image/") && opts.includeFiles !== false) {
    const src = f.dataUri ?? (f.url ? await fileToDataUri(f.url, cwd) : undefined)
    if (src) return `<div class="file-row"><img src="${src}" alt="${escapeHtml(name)}" loading="lazy"></div>`
  }
  const href = f.url?.startsWith("http") ? f.url : undefined
  const label = href ? `<a href="${escapeHtml(href)}">${escapeHtml(name)}</a>` : escapeHtml(name)
  return `<div class="file-row"><span>${label}${f.mime ? ` · ${escapeHtml(f.mime)}` : ""}</span></div>`
}

type DiffLine = { kind: "ctx" | "add" | "del"; text: string; old?: number; new?: number }
type DiffRow = { old?: DiffLine; new?: DiffLine }
type DiffHunk = { header: string; rows: DiffRow[] }

function detectLanguage(filePath: string): string | undefined {
  const ext = path.extname(filePath).toLowerCase()
  const map: Record<string, string> = {
    ".php": "php", ".js": "javascript", ".jsx": "javascript", ".ts": "typescript",
    ".tsx": "typescript", ".json": "json", ".css": "css", ".scss": "scss",
    ".html": "xml", ".vue": "xml", ".py": "python", ".rb": "ruby", ".go": "go",
    ".rs": "rust", ".java": "java", ".sql": "sql", ".sh": "bash", ".php5": "php",
    ".yml": "yaml", ".yaml": "yaml", ".md": "markdown", ".xml": "xml",
    ".cs": "csharp", ".cpp": "cpp", ".c": "c", ".h": "c", ".kt": "kotlin", ".swift": "swift",
    ".toml": "ini", ".ini": "ini", ".config": "ini", ".env": "ini",
  }
  return map[ext]
}

function countDiffStats(diff: string): { additions: number; deletions: number } {
  let add = 0
  let del = 0
  for (const line of diff.replace(/\r\n/g, "\n").split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++ ")) add++
    else if (line.startsWith("-") && !line.startsWith("--- ")) del++
  }
  return { additions: add, deletions: del }
}

function parseDiffHunks(diff: string): DiffHunk[] {
  const lines = diff.replace(/\r\n/g, "\n").split("\n")
  const hunks: DiffHunk[] = []
  let current: DiffHunk | undefined
  let oldLine = 0
  let newLine = 0
  const pendingRemovals: DiffLine[] = []
  const pendingAdditions: DiffLine[] = []

  const pushFlush = () => {
    const count = Math.max(pendingRemovals.length, pendingAdditions.length)
    for (let i = 0; i < count; i++) {
      current!.rows.push({ old: pendingRemovals[i], new: pendingAdditions[i] })
    }
    pendingRemovals.length = 0
    pendingAdditions.length = 0
  }

  const finish = () => {
    if (!current) return
    pushFlush()
    hunks.push(current)
    current = undefined
  }

  for (const raw of lines) {
    const line = raw
    const hunkMatch = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/)
    if (hunkMatch) {
      finish()
      oldLine = Number(hunkMatch[1])
      newLine = Number(hunkMatch[3])
      current = { header: line, rows: [] }
      continue
    }
    if (!current) continue
    if (line === "\\ No newline at end of file") continue

    if (line.startsWith("-")) {
      pendingRemovals.push({ kind: "del", text: line.slice(1), old: oldLine++ })
    } else if (line.startsWith("+")) {
      if (pendingRemovals.length === 0) {
        current.rows.push({ new: { kind: "add", text: line.slice(1), new: newLine++ } })
      } else {
        pendingAdditions.push({ kind: "add", text: line.slice(1), new: newLine++ })
        pushFlush()
      }
    } else {
      pushFlush()
      const text = line.startsWith(" ") ? line.slice(1) : line
      const ctx: DiffLine = { kind: "ctx", text, old: oldLine++, new: newLine++ }
      current.rows.push({ old: ctx, new: { ...ctx } })
    }
  }
  finish()
  return hunks
}

async function highlightDiffLine(text: string, language?: string): Promise<string> {
  if (!text) return ""
  if (language) {
    try {
      const mod = await import("highlight.js")
      const h = ((mod as any).default ?? mod) as any
      return h.highlight(text, { language, ignoreIllegals: true }).value as string
    } catch {
      return escapeHtml(text)
    }
  }
  return escapeHtml(text)
}

async function renderSplitDiff(diff: string, filePath?: string, counts?: { additions?: number; deletions?: number }): Promise<string> {
  const language = filePath ? detectLanguage(filePath) : undefined
  const hunks = parseDiffHunks(diff)
  const stats = counts
    ? { additions: counts.additions ?? 0, deletions: counts.deletions ?? 0 }
    : countDiffStats(diff)

  const summary =
    stats.additions || stats.deletions
      ? `<div class="diff-split-summary"><span class="diff-add-count">+${stats.additions}</span><span class="diff-remove-count">−${stats.deletions}</span></div>`
      : ""

  const renderPaneRow = async (side: DiffLine | null, pane: "left" | "right"): Promise<string> => {
    const cls = side
      ? side.kind === "add"
        ? " add"
        : side.kind === "del"
          ? " remove"
          : ""
      : " empty"
    const num = side ? (pane === "left" ? side.old ?? "" : side.new ?? "") : ""
    const code = side?.text ? await highlightDiffLine(side.text, language) : ""
    return `<div class="diff-row-pane"><div class="diff-num${cls}">${num}</div><div class="diff-code${cls}">${code}</div></div>`
  }

  let hunksHtml = ""
  let leftRows = ""
  let rightRows = ""
  for (const hunk of hunks) {
    hunksHtml += `<div class="diff-hunk">${escapeHtml(hunk.header)}</div>`
    for (const row of hunk.rows) {
      leftRows += await renderPaneRow(row.old ?? null, "left")
      rightRows += await renderPaneRow(row.new ?? null, "right")
    }
  }

  return (
    `<div class="diff-split">${summary}${hunksHtml}` +
    `<div class="diff-split-container">` +
    `<div class="diff-pane diff-pane-left"><div class="diff-pane-title">Before</div><div class="diff-rows-wrapper">${leftRows}</div></div>` +
    `<div class="diff-pane diff-pane-right"><div class="diff-pane-title">After</div><div class="diff-rows-wrapper">${rightRows}</div></div>` +
    `</div></div>`
  )
}

function synthesizeWriteDiff(filePath: string, content: string): string {
  const norm = content.replace(/\r/g, "").split("\n")
  if (norm.length && norm[norm.length - 1] === "") norm.pop()
  return (
    `--- a/${filePath}\n` +
    `+++ b/${filePath}\n` +
    `@@ -0,0 +1,${norm.length} @@\n` +
    norm.map((l) => `+${l}`).join("\n")
  )
}

async function renderConversation(conv: Conversation, opts: ExportOptions, cwd: string): Promise<string> {
  const blocks: string[] = []
  let turnIdx = 0
  for (const m of conv.messages) {
    turnIdx++
    const isUser = m.role === "user"
    const label = isUser ? "You" : "Assistant"
    const items: string[] = []
    for (const it of m.items) {
      if (it.kind === "text") {
        items.push(`<div class="say markdown">${it.html}</div>`)
      } else if (it.kind === "reasoning") {
        items.push(`<details class="think" data-ev="think"><summary>Reasoning</summary><div class="markdown">${it.html}</div></details>`)
      } else if (it.kind === "tool") {
        const t = it
        const isFileDiff = (t.tool === "edit" || t.tool === "apply_patch") && t.diff !== undefined
        const isWrite = (t.tool === "write" || t.tool === "create") && t.content !== undefined
        const dur = t.start && t.end ? formatDur(t.end - t.start) : ""
        const statusLabel = t.status === "error" ? "error" : t.status === "completed" ? "completed" : t.status
        const statusClass = ["completed", "error", "running", "pending"].includes(t.status) ? t.status : "running"
        const ev = isFileDiff || isWrite ? "diff" : "tool"
        if (isFileDiff || isWrite) {
          const file = t.filePath || t.title || "file"
          const diff = isWrite ? synthesizeWriteDiff(file, t.content as string) : (t.diff as string)
          items.push(
            `<section class="tool" data-ev="${ev}">` +
              `<header><span>✎</span><b>${escapeHtml(t.tool)}</b><code>${escapeHtml(file)}</code><span class="sp"></span><span class="stat"></span><span class="view"></span><span class="st ${statusClass === "error" ? "fail" : "ok"}">${escapeHtml(statusLabel)}</span>${dur ? `<span>${escapeHtml(dur)}</span>` : ""}</header>` +
              `<pre class="diffsrc" data-file="${escapeHtml(file)}">${escapeHtml(diff)}</pre>` +
              `</section>`,
          )
          continue
        }
        const shellCmd = toolToShellCommand(t.tool, t.input)
        const cmdText = shellCmd ?? (t.title ? String(t.title) : t.input.split("\n")[0]?.slice(0, 120) ?? "")
        let body = ""
        if (t.output != null && t.output !== "") {
          const oh = await highlightPlainAsync(t.output)
          body += `<pre class="term">${oh}</pre>`
        }
        const termIcon = t.tool === "bash" ? "▶" : "🔧"
        items.push(
          `<section class="tool" data-ev="${ev}">` +
            `<header><span>${termIcon}</span><b>${escapeHtml(t.tool)}</b><code>${escapeHtml(cmdText)}</code><span class="sp"></span><button class="btn copy" data-cmd="${escapeHtml(cmdText)}">Salin</button><span class="st ${statusClass === "error" ? "fail" : "ok"}">${escapeHtml(statusLabel)}</span>${dur ? `<span>${escapeHtml(dur)}</span>` : ""}</header>` +
            (body || "") +
            `</section>`,
        )
      } else if (it.kind === "file") {
        items.push(await renderFileItem(it, opts, cwd))
      } else if (it.kind === "annotation") {
        items.push(`<div class="annotation">${escapeHtml(it.text)}</div>`)
      }
    }
    if (m.error) items.push(`<div class="errbar">error: ${escapeHtml(m.error)}</div>`)
    if (!items.length) continue
    // Reconstruct: move leading text of user into .user
    let turnHtml = ""
    if (isUser) {
      const userTexts = items.filter(i => i.startsWith('<div class="say markdown">')).map(i => i.replace(/^<div class="say markdown">/, "").replace(/<\/div>$/, "")).join(" ")
      const rest = items.filter(i => !i.startsWith('<div class="say markdown">'))
      turnHtml = `<div class="user"><div class="markdown"><small>Kamu, ${escapeHtml(localTime(m.created))}</small>${userTexts}</div></div>` + rest.join("")
    } else {
      turnHtml = items.join("")
    }
    blocks.push(`<article class="turn" id="t${turnIdx}" data-label="${escapeHtml(label)}">${turnHtml}</article>`)
  }
  return blocks.join("\n")
}

export function shellQuote(s: string): string {
  if (s === "") return "''"
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(s)) return s
  return "'" + s.replace(/'/g, "'\\''") + "'"
}

function toolToShellCommand(tool: string, input: string): string | null {
  if (tool !== "grep" && tool !== "glob") return null
  let obj: any = null
  try {
    obj = JSON.parse(input)
  } catch {}
  if (!obj || typeof obj !== "object") return null
  if (tool === "grep") {
    const parts = ["grep", "-rn"]
    if (obj.literal) parts[1] = "-rnF"
    if (obj.caseSensitive === false) parts[1] += "i"
    if (obj.include) parts.push("--include=" + shellQuote(String(obj.include)))
    if (obj.pattern != null) parts.push(shellQuote(String(obj.pattern)))
    parts.push(shellQuote(String(obj.path ?? ".")))
    return parts.join(" ")
  }
  if (tool === "glob") {
    const pattern = obj.pattern != null ? String(obj.pattern) : "*"
    const dir = String(obj.path ?? ".")
    const globFlag = obj.hidden ? "" : ""
    if (pattern.startsWith("**/")) return `find ${shellQuote(dir)} -name ${shellQuote(pattern.slice(3))}${globFlag}`
    if (pattern.includes("/")) return `find ${shellQuote(dir)} -path ${shellQuote(pattern)}${globFlag}`
    return `find ${shellQuote(dir)} -name ${shellQuote(pattern)}${globFlag}`
  }
  return null
}

export async function renderDocument(conv: Conversation, opts: ExportOptions, cwd: string): Promise<string> {
  const meta = conv.meta
  const title = `${meta.title} - opencode export`
  const body = await renderConversation(conv, opts, cwd)
  const modelNote = meta.model ? `${meta.model.providerID}/${meta.model.id}` : "opencode"
  const footer =
    `Generated ${localTime(Date.now())} by opencode export_session · ${conv.stats.messages} messages · ` +
    `${conv.stats.tools} tool calls · model ${escapeHtml(modelNote)}`
  const initialTheme = opts.theme === "light" || opts.theme === "dark" ? opts.theme : ""

  // Redaction banner: shown when any value was hidden and redaction is on
  let banner = ""
  if (conv.stats.redactions > 0 && opts.redact !== false) {
    banner = `<div class="redact-banner"><strong>Redacted:</strong> ${conv.stats.redactions} value${conv.stats.redactions === 1 ? "" : "s"} hidden from this export. Re-export with <code>--no-redact</code> to include them.</div>`
  }

  // Build rail navigation: outline, filters, file list
  const turns = conv.messages
  // Collect unique files from edit/write tools
  const allFiles: Set<string> = new Set()
  const fileData: Map<string, { additions: number; deletions: number }> = new Map()
  for (const m of turns) {
    for (const it of m.items ?? []) {
      if (it.kind === "tool" && (it.tool === "edit" || it.tool === "write")) {
        const file = it.filePath || it.title || "file"
        allFiles.add(file)
        if (it.additions !== undefined || it.deletions !== undefined) {
          const existing = fileData.get(file) || { additions: 0, deletions: 0 }
          if (it.additions !== undefined) existing.additions += it.additions
          if (it.deletions !== undefined) existing.deletions += it.deletions
          fileData.set(file, existing)
        }
      }
    }
  }

  // Build outline buttons from turns
  const outlineButtons = turns.map((turn, i) => {
    const role = turn.role
    const roleClass = role === "user" ? "user" : "assistant"
    // Count think/tool/diff/term events in this turn
    const thinkCount = (turn.items ?? []).filter((it: any) => it.kind === "reasoning").length
    const toolCount = (turn.items ?? []).filter((it: any) => it.kind === "tool").length
    const diffCount = (turn.items ?? []).filter((it: any) => it.kind === "tool" && it.tool === "edit").length
    const termCount = (turn.items ?? []).filter((it: any) => it.kind === "tool" && it.tool === "term" || it.kind === "text").length
    // Simplified: just count item kinds
    const thinkItems = (turn.items ?? []).filter((it: any) => it.kind === "reasoning" || (it.kind === "tool" && it.tool === "think"))
    const toolItems = (turn.items ?? []).filter((it: any) => it.kind === "tool" && it.tool !== "edit" && it.tool !== "term")
    const diffItems = (turn.items ?? []).filter((it: any) => it.kind === "tool" && it.tool === "edit")
    const termItems = (turn.items ?? []).filter((it: any) => it.kind === "tool" && it.tool === "term")

    return `<li>
      <button class="ol button" data-turn="${i}" aria-current="${i === 0 ? "true" : "false"}">
        <span class="t-think">${thinkItems.length}</span>
        <span class="t-tool">${toolItems.length}</span>
        <span class="t-diff">${diffItems.length}</span>
        <span class="t-term">${termItems.length}</span>
        <span class="turn-role">${roleClass}</span> ${i + 1}
      </button>
    </li>`
  }).join("")

  // Build filter checkboxes
  const filterCheckboxes = `
    <div class="filters">
      <label><input type="checkbox" id="filter-think" checked> Think</label>
      <label><input type="checkbox" id="filter-tool" checked> Tool</label>
      <label><input type="checkbox" id="filter-diff" checked> Diff</label>
      <label><input type="checkbox" id="filter-term" checked> Term</label>
    </div>`

  // Build file list links
  const fileList = Array.from(allFiles).map(file => {
    const data = fileData.get(file) || { additions: 0, deletions: 0 }
    return `<a class="files" href="#${slugify(file)}">
      ${escapeHtml(file)} <span class="n">${data.additions > 0 ? `+${data.additions}` : ""}${data.deletions > 0 ? `-${data.deletions}` : ""}</span>
    </a>`
  }).join("")

  return `<!doctype html>
<html lang="en"${initialTheme ? ` data-theme-initial="${initialTheme}"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="generator" content="opencode-export-html">
<title>${escapeHtml(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400;6..72,600&family=JetBrains+Mono:wght@400;600&display=swap">
<style>${CSS}</style>
</head>
<body>
<aside class="rail" id="rail" aria-label="Navigasi sesi">
  <h1>${escapeHtml(meta.title || "Session")}</h1>
  <p class="meta">${escapeHtml(modelNote)}</p>
  <h2>Alur sesi</h2>
  <ul class="ol" id="outline"></ul>
  <h2>Tampilkan</h2>
  <div class="filters" id="filters">
    <label><input type="checkbox" data-f="think" checked> Reasoning</label>
    <label><input type="checkbox" data-f="tool" checked> Aksi tool</label>
    <label><input type="checkbox" data-f="diff" checked> Perubahan file</label>
    <label><input type="checkbox" data-f="term" checked> Terminal</label>
  </div>
  <h2>File berubah</h2>
  <ul class="files" id="files"></ul>
  <h2>Shortcut</h2>
  <div class="keys-wrap">
    <ul class="keys">
      <li>Turn berikut / sebelum <span><kbd>j</kbd> <kbd>k</kbd></span></li>
      <li>Buka semua reasoning <kbd>r</kbd></li>
      <li>Cari <kbd>/</kbd></li>
      <li>Unified / split diff <kbd>d</kbd></li>
      <li>Ganti tema <kbd>t</kbd></li>
    </ul>
  </div>
</aside>
<main>
<div class="top">
<button class="btn" id="menu" aria-label="Buka navigasi">Menu</button>
<input type="search" id="q" placeholder="Cari di sesi ( / )" aria-label="Cari di sesi">
<span id="count" class="btn" style="border:0;background:none"></span>
<button class="btn" id="mode" aria-pressed="false">Split diff</button>
<button class="btn" id="theme">Tema</button>
</div>
<div class="doc">
${banner}
${body}
<footer class="sum">${footer}</footer>
</div>
</main>
<script>${JS}</script>
</body>
</html>
`
}

/* ---------------------------- JSON/MD Writers ----------------------------- */

interface JsonExport {
  schemaVersion: number
  source: string
  meta: SessionMeta
  stats: Conversation["stats"]
  messages: Array<{
    role: string
    providerID?: string
    modelID?: string
    created: number
    completed?: number
    finish?: string
    error?: string
    items: Array<{
      id: string
      kind: string
      text?: string
      html?: string
      tool?: string
      title?: string
      status?: string
      command?: string
      input?: string
      output?: string
      diff?: string
      filePath?: string
      additions?: number
      deletions?: number
      mime?: string
      filename?: string
      dataUri?: string
      url?: string
      annotations?: string
    }>
  }>
}

function generateId(): string {
  return Math.random().toString(36).slice(2, 10)
}

export async function writeJson(conv: Conversation, opts: ExportOptions, cwd: string): Promise<string> {
  const formats = opts.format ? opts.format.split(",").map(f => f.trim()) : ["html"]
  const includeReasoning = opts.includeReasoning ?? true
  const redact = opts.redact !== false

  const file = exportBasePath(opts, cwd, conv.meta) + ".json"

  const messages = conv.messages.map((m, msgIdx) => {
    // Filter out reasoning items if includeReasoning is false
    const filteredItems = includeReasoning
      ? m.items
      : m.items.filter(it => it.kind !== "reasoning")

    const items = filteredItems.map((it, itemIdx) => {
      const baseItem: any = {
        id: `${msgIdx}-${itemIdx}`,
        kind: it.kind,
      }

      if (it.kind === "text") {
        baseItem.text = it.rawText
        baseItem.html = it.html
      } else if (it.kind === "reasoning") {
        baseItem.text = it.rawText
        baseItem.html = it.html
      } else if (it.kind === "tool") {
        baseItem.tool = it.tool
        baseItem.title = it.title
        baseItem.status = it.status
        baseItem.command = it.rawInput
        baseItem.input = it.rawInput
        baseItem.output = it.rawOutput
        baseItem.diff = it.rawDiff
        baseItem.filePath = it.filePath
        baseItem.additions = it.additions
        baseItem.deletions = it.deletions
        if (it.content !== undefined && it.content !== "") {
          baseItem.content = it.content
        }
        if (it.attachments && it.attachments.length) {
          baseItem.attachments = it.attachments.map(a => ({
            kind: a.kind,
            mime: a.mime,
            filename: a.filename,
            url: a.url,
            dataUri: a.dataUri,
          }))
        }
      } else if (it.kind === "file") {
        baseItem.mime = it.mime
        baseItem.filename = it.filename
        baseItem.dataUri = it.dataUri
        baseItem.url = it.url
      } else if (it.kind === "annotation") {
        baseItem.annotations = it.text
      }

      return baseItem
    })

    return {
      role: m.role,
      providerID: m.providerID,
      modelID: m.modelID,
      created: m.created,
      completed: m.completed,
      finish: m.finish,
      error: m.error,
      items,
    }
  })

  const json: JsonExport = {
    schemaVersion: 1,
    source: "opencode-export-html",
    meta: conv.meta,
    stats: conv.stats,
    messages,
  }

  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, JSON.stringify(json, null, 2), "utf-8")

  return file
}

/* ------------------------------ JSON/MD path helpers ----------------------------- */

function stripExtension(p: string): string {
  return p.replace(/\.[^./]+$/, "")
}

/** Base output path shared by every format: --output is the base (its
 *  extension is stripped so formats never double-extend), otherwise
 *  exports/<title>-<timestamp>. */
function exportBasePath(opts: ExportOptions, cwd: string, meta: SessionMeta): string {
  if (opts.output) {
    return stripExtension(path.resolve(cwd || process.cwd(), opts.output))
  }
  const dir = path.join(cwd || process.cwd(), "exports")
  const base = slugify(meta.title) || `session-${meta.id.slice(-8)}`
  return path.join(dir, `${base}-${stamp()}`)
}

function hhmm(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}

function escapeMdInline(s: string): string {
  return s.replace(/`/g, "\\`")
}

/** Human-readable Markdown archive. Independent from the HTML renderer: raw
 *  (already redacted) text is written as-is, reasoning is a blockquote shown
 *  by default and dropped with --no-include-reasoning. */
export async function writeMd(conv: Conversation, opts: ExportOptions, cwd: string): Promise<string> {
  const formats = opts.format ? opts.format.split(",").map(f => f.trim()) : ["html"]
  const includeReasoning = opts.includeReasoning ?? true

  const file = exportBasePath(opts, cwd, conv.meta) + ".md"
  const lines: string[] = []
  const modelNote = conv.meta.model ? `${conv.meta.model.providerID}/${conv.meta.model.id}` : "opencode"

  lines.push(`# ${escapeMdInline(conv.meta.title)}`)
  lines.push("")
  lines.push(`_Session ${conv.meta.id} · model ${modelNote} · generated ${localTime(Date.now())}_`)
  lines.push("")

  let turnNo = 0
  for (const m of conv.messages) {
    turnNo++
    const role = m.role === "user" ? "user" : "assistant"
    lines.push(`## ${turnNo} · ${role} · ${hhmm(m.created)}`)
    lines.push("")
    for (const it of m.items) {
      if (it.kind === "reasoning" && !includeReasoning) continue
      if (it.kind === "text") {
        lines.push(it.rawText ?? "")
        lines.push("")
      } else if (it.kind === "reasoning") {
        lines.push("> **Reasoning**")
        for (const line of (it.rawText ?? "").split("\n")) lines.push(`> ${line}`)
        lines.push("")
      } else if (it.kind === "tool") {
        lines.push(`**Tool \`${escapeMdInline(it.tool)}\`** — ${escapeMdInline(it.status)}`)
        lines.push("")
        // For write/create tools with content, show the file content with proper language
        if ((it.tool === "write" || it.tool === "create") && it.content != null && it.content !== "") {
          const lang = it.filePath ? detectLanguage(it.filePath) : "text"
          lines.push(`\`\`\`${lang}`)
          lines.push(escapeMdInline(it.content))
          lines.push("```")
          lines.push("")
          if (it.output != null && it.output !== "") {
            lines.push("```text")
            lines.push(escapeMdInline(it.output))
            lines.push("```")
            lines.push("")
          }
        } else {
          const shellCmd = toolToShellCommand(it.tool, it.input)
          const cmdText = shellCmd ?? (it.title ? String(it.title) : it.input.split("\n")[0]?.slice(0, 120) ?? "")
          lines.push("```bash")
          lines.push(`$ ${escapeMdInline(cmdText)}`)
          lines.push("```")
          lines.push("")
          if (it.diff) {
            lines.push("```diff")
            lines.push(escapeMdInline(it.diff))
            lines.push("```")
            lines.push("")
          } else if (it.output != null && it.output !== "") {
            lines.push("```text")
            lines.push(escapeMdInline(it.output))
            lines.push("```")
            lines.push("")
          } else if (it.content != null && it.content !== "") {
            lines.push("```text")
            lines.push(escapeMdInline(it.content))
            lines.push("```")
            lines.push("")
          }
        }
      } else if (it.kind === "annotation") {
        lines.push(`*${it.text}*`)
        lines.push("")
      }
    }
  }

  lines.push("")
  lines.push("---")
  lines.push(`_Exported by opencode export_session · ${conv.stats.messages} messages · ${conv.stats.tools} tool calls_`)

  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, lines.join("\n"), "utf-8")
  return file
}

/* ------------------------------ 7. tool ---------------------------------- */

function resolveOutput(opts: ExportOptions, cwd: string, meta: SessionMeta): string {
  return exportBasePath(opts, cwd, meta) + ".html"
}

/* ----------------- 7. V2 message normalization ---------------------- */
/* V2 ctx.session.context() returns SessionMessageInfo[] (typed message
 * variants), while loadConversation() consumes the { info, parts } shape.
 * This adapter bridges the two without touching the renderer. */

type V2Part = { type: string; [k: string]: any }
type V2Info = { role: string; [k: string]: any }

function v2File(f: any): FileRender {
  const mime = f?.mime
  const dataUri = typeof f?.data === "string" && mime ? `data:${mime};base64,${f.data}` : undefined
  return {
    kind: "file",
    mime,
    filename: f?.name ?? f?.filename,
    url: f?.source?.uri ?? f?.uri ?? f?.url,
    dataUri,
  }
}

function toolContent(st: any): { output: string; attachments: FileRender[] } {
  const content = Array.isArray(st?.content) ? st.content : []
  const attachments: FileRender[] = []
  const lines: string[] = []
  for (const c of content) {
    if (c?.type === "text") lines.push(String(c.text ?? ""))
    else if (c?.type === "file") attachments.push(v2File(c))
    else lines.push(JSON.stringify(c ?? null))
  }
  return { output: lines.filter((line) => line !== "").join("\n"), attachments }
}

function toolStateToLegacy(name: string, st: any): { tool: string; state: any; attachments: FileRender[] } {
  const status = st?.status
  const { output, attachments } = toolContent(st)
  // For write/create tools, preserve the file content from input.content
  let content: string | undefined
  if ((name === "write" || name === "create") && st.input && typeof st.input.content === "string") {
    content = st.input.content
  }
  if (status === "completed") {
    return {
      tool: name,
      state: { status, input: st.input ?? {}, output, title: st.title, metadata: st.metadata, attachments, content },
      attachments,
    }
  }
  if (status === "error") {
    const err = st.error
    const message = typeof err === "string" ? err : (err?.data?.message ?? err?.message ?? JSON.stringify(err ?? null))
    return {
      tool: name,
      state: { status, input: st.input ?? {}, error: message, output: output || undefined, attachments, content },
      attachments,
    }
  }
  return { tool: name, state: { status: "pending", input: st?.input ?? {}, attachments, content }, attachments }
}

export function normalizeV2Messages(messages: any[]): Array<{ info: V2Info; parts: V2Part[] }> {
  const out: Array<{ info: V2Info; parts: V2Part[] }> = []
  for (const m of messages ?? []) {
    if (!m || typeof m !== "object") continue
    // Already legacy-shaped (e.g. fixtures / tests): pass through.
    if ("info" in m || "parts" in m) {
      out.push({ info: (m as any).info ?? {}, parts: (m as any).parts ?? [] })
      continue
    }
    if (m.type === "user") {
      const parts: V2Part[] = [{ type: "text", text: String(m.text ?? "") }]
      for (const f of m.files ?? []) {
        const file = v2File(f)
        parts.push({
          type: "file",
          mime: file.mime,
          filename: file.filename,
          url: file.url,
          dataUri: file.dataUri,
        })
      }
      out.push({ info: { role: "user", time: m.time }, parts })
    } else if (m.type === "assistant") {
      const model = m.model ?? {}
      const info: V2Info = {
        role: "assistant",
        time: m.time,
        modelID: model.id,
        providerID: model.providerID,
        agent: m.agent,
        finish: m.finish,
        error: m.error ? (typeof m.error === "string" ? m.error : (m.error?.data?.message ?? m.error?.message)) : undefined,
      }
      const parts: V2Part[] = []
      for (const c of m.content ?? []) {
        if (c?.type === "text") parts.push({ type: "text", text: String(c.text ?? ""), synthetic: c.synthetic, ignored: c.ignored })
        else if (c?.type === "reasoning") parts.push({ type: "reasoning", text: String(c.text ?? "") })
        else if (c?.type === "tool") {
          const t = toolStateToLegacy(String(c.name ?? "tool"), c.state ?? {})
          parts.push({ type: "tool", tool: t.tool, state: t.state, attachments: t.attachments })
        } else if (c) parts.push({ type: String(c.type ?? "unknown").replace(/-/g, " ") })
      }
      if (m.finish) parts.push({ type: "step-finish", tokens: m.tokens ?? {}, cost: m.cost })
      out.push({ info, parts })
    }
    // Other V2 message kinds (system, compaction, idle, …) carry no
    // exportable content: skip them.
  }
  return out
}

let fullHistoryClient: any | undefined

async function getFullHistoryClient() {
  if (fullHistoryClient) return fullHistoryClient
  const [{ discover }, { OpenCode }] = await Promise.all([
    import("@opencode/client/service"),
    import("@opencode/client"),
  ])
  const endpoint = await discover()
  if (!endpoint) throw new Error("OpenCode local service not found")
  const headers = endpoint.auth
    ? {
        authorization: `Basic ${Buffer.from(`${endpoint.auth.username}:${endpoint.auth.password}`).toString("base64")}`,
      }
    : undefined
  fullHistoryClient = OpenCode.make({ baseUrl: endpoint.url, headers })
  return fullHistoryClient
}

async function fetchFullHistory(sessionID: string): Promise<any[]> {
  const client = await getFullHistoryClient()
  const messages: any[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < 100; page++) {
    const result = await client.message.list({
      sessionID,
      limit: 200,
      ...(cursor ? { cursor } : { order: "asc" }),
    })
    const data = result.data ?? []
    messages.push(...data)
    const next = result.cursor?.next
    if (!next || data.length === 0 || seen.has(next)) break
    seen.add(next)
    cursor = next
  }
  return messages
}

export async function resolveSessionMessages(
  ctx: any,
  sessionID: string,
  fullHistory?: (sessionID: string) => Promise<any[]>,
): Promise<any[]> {
  const context = await ctx.session.context({ sessionID })
  const compacted = (context ?? []).some((message: any) => message?.type === "compaction")
  if (!compacted) return context
  try {
    return await (fullHistory ?? fetchFullHistory)(sessionID)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`Cannot read the full session transcript after compaction: ${reason}`)
  }
}

export async function exportCurrentSessionV2(
  ctx: any,
  sessionID: string,
  opts: ExportOptions,
  signal?: AbortSignal,
  fullHistory?: (sessionID: string) => Promise<any[]>,
): Promise<{ files: string[]; conversation: Conversation }> {
  const check = () => {
    if (signal?.aborted) throw new DOMException("Export aborted", "AbortError")
  }

  check()
  const session = await ctx.session.get({ sessionID })
  check()
  const rawMessages = await resolveSessionMessages(ctx, sessionID, fullHistory)

  const cwd = ctx.location?.directory || process.cwd()
  const sessionForMeta = { ...(session ?? {}), id: session?.id ?? sessionID, directory: session?.directory ?? cwd }
  check()
  
  // Default includeReasoning to true for all formats
  const formats = opts.format ? opts.format.split(",").map(f => f.trim()) : ["html"]
  const includeReasoning = opts.includeReasoning ?? true
  const optsWithReasoning = { ...opts, includeReasoning }
  
  const conversation = await loadConversation(sessionForMeta, normalizeV2Messages(rawMessages), optsWithReasoning, signal)
  check()
  
  const files: string[] = []
  
  for (const format of formats) {
    if (format === "html") {
      const html = await renderDocument(conversation, opts, cwd)
      check()
      const file = resolveOutput(opts, cwd, conversation.meta)
      await fs.mkdir(path.dirname(file), { recursive: true })
      await fs.writeFile(file, html, "utf-8")
      files.push(file)
    } else if (format === "json") {
      const file = await writeJson(conversation, opts, cwd)
      check()
      files.push(file)
    } else if (format === "md") {
      const file = await writeMd(conversation, opts, cwd)
      check()
      files.push(file)
    }
  }
  
  return { files, conversation }
}

const EXPORT_STATUS_FILE = ".export-session.json"

type ExportStatus =
  | { status: "running"; started: number }
  | { status: "done"; started: number; file?: string; files: string[]; messages?: number; tools?: number }
  | { status: "error"; started: number; message: string }

export async function writeExportStatus(cwd: string, status: ExportStatus): Promise<void> {
  try {
    const directory = path.join(cwd, "exports")
    await fs.mkdir(directory, { recursive: true })
    const file = path.join(directory, EXPORT_STATUS_FILE)
    const temporary = `${file}.tmp`
    await fs.writeFile(temporary, JSON.stringify(status), "utf-8")
    await fs.rename(temporary, file)
  } catch {
    // Status is only for TUI feedback; never block the export.
  }
}

/* -------------------------- 8. plugin export ------------------------------ */

export default Plugin.define({
  id: "export-html",
  async setup(ctx) {
    const directory = ctx.location?.directory ?? ""
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "export_session",
        description:
          "Export the current opencode conversation to a single-file, offline-portable HTML report (all CSS/JS/theme inline, local images embedded as data URIs).",
        input: {
          type: "object",
          properties: {
            output: { type: "string", description: "Target .html file path (default: <project>/exports/<title>-<timestamp>.html)" },
            theme: { type: "string", enum: ["auto", "light", "dark"], description: "Initial colour theme of the generated file" },
            includeReasoning: { type: "boolean", description: "Include collapsed reasoning/thinking blocks (default true)" },
            includeFiles: { type: "boolean", description: "Embed local file/image attachments as data URIs (default true)" },
            redact: { type: "boolean", description: "Redact obvious secrets (API keys, tokens, {env:VAR} refs); default true" },
            title: { type: "string", description: "Override the title shown in the report header" },
            format: { type: "string", description: "Comma-separated export formats: json,md,html (default: html)" },
          },
          additionalProperties: false,
        },
        async execute(input, context) {
          const args = (input ?? {}) as ExportOptions
          const opts: ExportOptions = {
            output: args.output,
            theme: args.theme,
            includeReasoning: args.includeReasoning,
            includeFiles: args.includeFiles,
            redact: args.redact,
            title: args.title,
            format: args.format,
          }
          const { files, conversation } = await exportCurrentSessionV2(ctx, context.sessionID, opts, context.signal)
          const s = conversation.stats
          const totalSize = files.reduce((sum, f) => {
            try { return sum + statSync(f).size } catch { return sum }
          }, 0)
          const rel = files.map(f => f.startsWith(directory) ? f.slice(directory.length) : f).join("\n")
          const text =
            `Exported conversation "${conversation.meta.title}" to:\n${files.join("\n")}\n\n` +
            `${s.messages} messages · ${s.tools} tool calls · ${s.errors} errors · ${(totalSize / 1024).toFixed(1)} KiB` +
            (s.reasoning ? ` · ${s.reasoning} reasoning block(s)` : "") +
            (s.redactions > 0 ? ` · ${s.redactions} value(s) redacted` : "") +
            `\n\nOpen it with \`open "${files[0]}"\``
          return {
            content: text,
            metadata: { files, size: totalSize, messages: s.messages, tools: s.tools, errors: s.errors, redactions: s.redactions },
          }
        },
      })
    })

    await ctx.command.transform((editor) => {
      editor.add({
        name: "export-session",
        description:
          "Export this conversation to a single-file HTML report immediately, without prompting the model or appending to the session.",
        async execute({ sessionID, prompt }) {
          const cwd = ctx.location?.directory || process.cwd()
          const started = Date.now()
          try {
            const opts = parseExportArgs(prompt.text)
            await writeExportStatus(cwd, { status: "running", started })
            const { files, conversation } = await exportCurrentSessionV2(ctx, sessionID, opts)
            await writeExportStatus(cwd, {
              status: "done",
              started,
              file: files[0],
              files,
              messages: conversation.stats.messages,
              tools: conversation.stats.tools,
            })
            if (opts.open !== false && files.length > 0) openReport(files[0])
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            await writeExportStatus(cwd, { status: "error", started, message })
            throw error
          }
        },
      })
    })
  },
})