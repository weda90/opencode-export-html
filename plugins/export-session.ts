import { Plugin } from "@opencode/plugin"
import * as os from "node:os"
import * as path from "node:path"
import { promises as fs } from "node:fs"
import { openReport } from "./open-report"

/* ============================================================================
 * export_session — export the current opencode conversation to a single, portable,
 * offline-friendly HTML/Markdown/JSON file (all CSS/JS/theme inline, local images embedded).
 *
 * Sections:
 *   1. types
 *   2. helpers (slugify, time, escape, entities, model parse, file io)
 *   3. redaction (ON by default)
 *   4. markdown -> sanitized HTML -> highlight pass
 *   5. session loading + normalization
 *   6. renderer + HTML template (CSS/JS inline)
 *   7. V2 message normalization
 *   8. tool registration
 *   9. plugin export
 * ==========================================================================*/

/* ------------------------------- 1. types ------------------------------- */

export type ExportOptions = {
  output?: string
  theme?: "auto" | "light" | "dark"
  includeReasoning?: boolean
  includeFiles?: boolean
  redact?: boolean | "none"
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
  /** Raw tool input (object when the tool takes structured args), already redacted. */
  inputData?: unknown
  output?: string
  error?: string
  start?: number
  end?: number
  attachments: FileRender[]
  diff?: string
  filePath?: string
  fileStats?: Array<{ path: string; additions: number; deletions: number }>
  content?: string
  additions?: number
  deletions?: number
}

type ItemRender =
  | { kind: "text"; role: string; text: string; html: string }
  | { kind: "reasoning"; text: string; html: string }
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
        const formats = value.split(",").map((f) => f.trim().toLowerCase())
        const canonical: string[] = []
        for (const f of formats) {
          if (f === "export-html" || f === "html") canonical.push("html")
          else if (f === "md" || f === "markdown") canonical.push("md")
          else if (f === "json") canonical.push("json")
          else throw new Error(`Unknown format: ${f}`)
        }
        opts.format = canonical.join(",")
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
  if (!isFinite(ms) || ms < 0) return "—"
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
  if (!c || !isFinite(c) || c <= 0) return "—"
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

/** Strip HTML tags from a string, leaving plain text. */
export function stripHtml(s: string): string {
  return s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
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

/** Redaction is on by default; `false` and the string `"none"` both disable it. */
export function redactionEnabled(opts: ExportOptions): boolean {
  return opts.redact !== false && opts.redact !== "none"
}

/** Redact a structured tool input while keeping its JSON shape when possible. */
function redactValue(value: unknown): unknown {
  if (value == null) return value
  let text: string | undefined
  try {
    text = typeof value === "string" ? value : JSON.stringify(value)
  } catch {
    return "[unserializable input]"
  }
  if (typeof text !== "string") return value
  const { text: out } = applyRedaction(text, "tool")
  if (out === text) return value
  if (typeof value === "string") return out
  try {
    return JSON.parse(out)
  } catch {
    // Keep the redacted text rather than falling back to the original secret.
    return out
  }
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
  let out = html.replace(/(<pre><code class="language-)([^"]+)(">)([\s\S]*?)(<\/code><\/pre>)/g, (_m, open, lang, mid, inner, close) => {
    return `${open}${lang} hljs${mid}${run(entityDecode(inner), lang)}${close}`
  })
  out = out.replace(/(<pre><code>)([\s\S]*?)(<\/code><\/pre>)/g, (_m, open, inner, close) => {
    return `${open}${run(entityDecode(inner))}${close}`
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

const EXPORT_PROMPT_MARKERS = ["offline-portable HTML report", "`export_html`"]

/** True when a user text part is our own /export-session slash-command prompt. */
export function isExportHtmlPrompt(text: string, role?: string): boolean {
  if (role === "assistant") return false
  return EXPORT_PROMPT_MARKERS.every((m) => text.includes(m))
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

  const redact = redactionEnabled(opts)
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
        const perFileStats = fileEntries.length
          ? fileEntries
              .filter((f) => typeof f?.file === "string")
              .map((f) => {
                const patch = typeof f.patch === "string" ? f.patch : ""
                const counts = diffCounts(patch)
                return {
                  path: String(f.file),
                  additions: typeof f.additions === "number" ? (f.additions as number) : counts.additions,
                  deletions: typeof f.deletions === "number" ? (f.deletions as number) : counts.deletions,
                }
              })
          : filePath
            ? [{ path: filePath, additions: additions ?? 0, deletions: deletions ?? 0 }]
            : undefined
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
        const inputData = redact ? redactValue(inputRaw) : inputRaw

        let contentText: string | undefined
        if (content !== undefined) {
          const rc = redact ? applyRedaction(content, "tool") : { text: content, count: 0 }
          redactions += rc.count
          contentText = rc.text
        }

        let outputText: string | undefined
        if (status === "error") outputText = rawText(st.error)
        else if (st.output != null) outputText = rawText(st.output)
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
          inputData,
          output: outputText,
          error: status === "error" ? outputText : undefined,
          start: st.time?.start,
          end: st.time?.end,
          attachments,
          diff: diffText,
          filePath,
          fileStats: perFileStats,
          content: contentText,
          additions,
          deletions,
        })
      } else if (t === "reasoning") {
        statReasoning++
        if (opts.includeReasoning) {
          const rt = redact ? applyRedaction(rawText(part.text), "all") : { text: rawText(part.text), count: 0 }
          redactions += rt.count
          items.push({ kind: "reasoning", text: rt.text, html: await markdownToHtml(rt.text) })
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
        items.push({ kind: "text", role: info.role || "assistant", text: tt.text, html: await markdownToHtml(tt.text) })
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

// CSS from docs/designs/template.html (with lang="en" for tests)
const CSS = `
/* 1. TOKENS: semua warna lewat variabel, jadi tema gelap cukup mengganti nilainya */
:root{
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
*{box-sizing:border-box}
html{height:100%;scroll-padding-top:4.5rem}
body{margin:0;min-height:100%;background:var(--bg);color:var(--ink);font:17px/1.6 var(--serif);display:grid;grid-template-columns:290px minmax(0,1fr)}
button,input{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}

/* 2. RAIL: navigasi tetap (sticky). Isinya outline, filter, file, shortcut */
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
.ol button{display:block;width:100%;text-align:left;background:none;border:0;border-left:3px solid transparent;padding:.4rem .5rem;cursor:pointer;border-radius:0 6px 6px 0}
.ol button:hover{background:var(--line)}
.ol button[aria-current="true"]{border-left-color:var(--accent);background:var(--line)}
.ticks{display:flex;gap:3px;margin-top:.3rem}
.ticks i{width:14px;height:5px;border-radius:2px}  /* ide utama: satu tick = satu event dalam turn */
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
.top input[type=search]{flex:1;min-width:0;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:.4rem .7rem;font:14px var(--mono)}
.btn{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:.35rem .7rem;font:13px var(--mono);cursor:pointer;white-space:nowrap}
.btn[aria-pressed="true"]{border-color:var(--accent);color:var(--accent)}
#menu{display:none}
.doc{max-width:780px;margin:0 auto;padding:1.5rem 1.25rem 4rem}
.turn{padding:1.4rem 0;border-bottom:1px solid var(--line)}
.turn.dim{opacity:.25}
.user{background:var(--panel);border-radius:12px;padding:.8rem 1rem;margin:0 0 1rem;font-weight:600}
.user small{display:block;font:400 12px var(--mono);color:var(--mute);margin-bottom:.2rem}
.say{margin:.8rem 0}

/* markdown rendered elements */
.markdown{overflow-wrap:break-word}
.markdown pre{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:.6rem .8rem;font:13px/1.5 var(--mono);overflow-x:auto}
.markdown code,.user code{font-family:var(--mono);font-size:0.9em}
.markdown blockquote{margin:0;padding-left:1rem;border-left:3px solid var(--line);color:var(--mute)}
.markdown table{display:block;max-width:100%;overflow-x:auto;border-collapse:collapse}
.markdown th,.markdown td{border:1px solid var(--line);padding:.4rem .6rem;text-align:left}
.markdown th{background:var(--panel)}
.markdown img,.user img{max-width:100%;height:auto;border-radius:6px;border:1px solid var(--line)}

/* reasoning: lebih redup, serif miring, garis ungu di kiri, tertutup secara default */
details.think{margin:.8rem 0;border-left:3px solid var(--think);padding-left:.9rem;color:var(--mute);overflow:hidden}
details.think summary{cursor:pointer;font:13px var(--mono);color:var(--think);list-style:none}
details.think summary::-webkit-details-marker{display:none}
details.think[open]{max-height:60vh;overflow:auto}
details.think p{font-style:italic;margin:.5rem 0 0}

/* tool card: header ringkas, body bisa berupa diff atau terminal */
.tool{border:1px solid var(--line);border-radius:10px;margin:1rem 0;overflow:hidden;background:var(--bg)}
.tool>header{display:flex;gap:.6rem;align-items:center;padding:.5rem .8rem;background:var(--panel);font:13px var(--mono);flex-wrap:wrap}
.tool>header b{color:var(--tool)}
.tool>header code{min-width:0;overflow-wrap:anywhere}
.tool>header .sp{flex:1}
.st{font:600 12px var(--mono);padding:.05rem .5rem;border-radius:99px;border:1px solid currentColor}
.st.ok{color:var(--diffc)}.st.fail{color:var(--del-fg)}
.view{display:flex;gap:2px}
.view .btn{padding:.05rem .5rem;font-size:12px}

/* diff: tiap baris = grid. Nomor lama, nomor baru, tanda, kode */
.diffbox{overflow-x:auto;font:13px/1.55 var(--mono)}
.dw{display:grid;width:max-content;min-width:max(100%,var(--w,0px))}
.r{display:grid;grid-template-columns:3.2em 3.2em 1.6em 1fr}
.r i,.c i{font-style:normal;text-align:right;padding-right:.6em;color:var(--mute);user-select:none}
.r b{text-align:center;font-weight:400;user-select:none}
.r code{white-space:pre;font:inherit;padding-right:1em}
.r.a{background:var(--add-bg)}.r.a code,.r.a b{color:var(--add-fg)}
.r.d{background:var(--del-bg)}.r.d code,.r.d b{color:var(--del-fg)}
/* nomor baris menempel di kiri (sticky) supaya tetap terlihat saat kode di-scroll */
.r i,.c i{position:sticky;left:0;z-index:1;background:var(--bg)}
.r i:nth-child(2){left:3.2em}
.r b{position:sticky;left:6.4em;z-index:1;background:var(--bg)}
.r.a i,.r.a b,.c.a i{background:var(--add-bg)}
.r.d i,.r.d b,.c.d i{background:var(--del-bg)}
.c.e i{background:var(--code)}
/* header hunk: pita latar membentang penuh, teksnya menempel di kiri area yang terlihat */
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

/* terminal: selalu gelap supaya terasa seperti terminal, di tema apa pun */
.term{margin:0;padding:.8rem 1rem;background:#0b1118;color:#cfd8e3;font:13px/1.55 var(--mono);overflow-x:auto;white-space:pre}
.term .p{color:#6fd69a}.term .g{color:#6fd69a}.term .r1{color:#ff7b7b}.term .y{color:#f0c060}.term .d{color:#6f7f93}.term .b{color:#7fb2ff}
.term .cmd{font-weight:600;color:#fff}

footer.sum{margin-top:2rem;font:13px var(--mono);color:var(--mute)}

/* filter: class di body menyembunyikan jenis event */
body.hide-think [data-ev=think],body.hide-tool [data-ev=tool],body.hide-diff [data-ev=diff],body.hide-term [data-ev=term]{display:none}

@media (max-width:860px){
  body{grid-template-columns:1fr}
  .rail{position:fixed;inset:0 auto 0 0;width:min(86vw,320px);z-index:20;transform:translateX(-100%);padding-top:calc(1.25rem + env(safe-area-inset-top,0px))}
  .rail.open{transform:none;box-shadow:0 0 0 100vmax rgba(0,0,0,.4)}
  #menu{display:inline-block}
}
@media (max-width:560px){
  .top{flex-wrap:wrap;padding:.6rem 1rem}
  .top input[type=search]{order:-1;width:100%;flex:1 1 100%;min-width:0}
  html{scroll-padding-top:calc(4.5rem + 4rem)}
}
`

// JS from docs/designs/template.html
const JS = `
/* 4. JS: tidak ada framework. Tiga tugas: render diff, bangun sidebar dari DOM, pasang shortcut */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let split = false;

/* a) Parse unified diff (teks biasa) menjadi baris bernomor. Ini format yang sama dengan \`git diff\`. */
function parseDiff(text) {
  const rows = []; let o = 0, n = 0;
  const lines = text.split('\\n'); if (lines[lines.length - 1] === '') lines.pop();
  for (const l of lines) {
    const m = l.match(/^@@ -(\\d+)(?:,\\d+)? \\+(\\d+)/);
    if (m) { o = +m[1]; n = +m[2]; rows.push({ t: 'h', x: l }); continue; }
    const c = l[0], x = l.slice(1);
    if (c === '-') rows.push({ t: 'd', o: o++, x });
    else if (c === '+') rows.push({ t: 'a', n: n++, x });
    else rows.push({ t: 'c', o: o++, n: n++, x });
  }
  return rows;
}
const cell = (r, side) => r
  ? \`<div class="c \${r.t === 'c' ? '' : r.t}"><i>\${r[side] ?? ''}</i><code>\${esc(r.x)}</code></div>\`
  : '<div class="c e"><i></i><code></code></div>';

function draw(box) {
  const rows = box._rows;
  box.classList.toggle('split', split);
  box.style.removeProperty('--w');
  if (!split) {
    box.innerHTML = '<div class="dw">' + rows.map(r => r.t === 'h' ? \`<div class="r h"><span>\${esc(r.x)}</span></div>\`
      : \`<div class="r \${r.t === 'c' ? '' : r.t}"><i>\${r.o ?? ''}</i><i>\${r.n ?? ''}</i><b>\${{ a: '+', d: '-', c: '' }[r.t]}</b><code>\${esc(r.x)}</code></div>\`).join('') + '</div>';
    return;
  }
  let L = '', R = '', i = 0;
  while (i < rows.length) {
    const r = rows[i];
    if (r.t === 'h') { L += \`<div class="r h"><span>\${esc(r.x)}</span></div>\`; R += '<div class="r h"><span>&nbsp;</span></div>'; i++; }
    else if (r.t === 'c') { L += cell(r, 'o'); R += cell(r, 'n'); i++; }
    else {
      const ds = [], as = [];
      while (rows[i] && rows[i].t === 'd') ds.push(rows[i++]);
      while (rows[i] && rows[i].t === 'a') as.push(rows[i++]);
      for (let k = 0; k < Math.max(ds.length, as.length); k++) { L += cell(ds[k], 'o'); R += cell(as[k], 'n'); }
    }
  }
  box.innerHTML = '<div class="sp2"><div class="pane"><div class="dw">' + L + '</div></div><div class="pane"><div class="dw">' + R + '</div></div></div>';
  /* samakan lebar scroll kedua sisi, lalu sinkronkan scrollLeft dua arah */
  const [a, b] = box.querySelectorAll('.pane');
  box.style.setProperty('--w', Math.max(a.firstChild.scrollWidth, b.firstChild.scrollWidth) + 'px');
  [[a, b], [b, a]].forEach(([s, t]) => s.addEventListener('scroll', () => { if (t.scrollLeft !== s.scrollLeft) t.scrollLeft = s.scrollLeft; }));
}

const stats = {};
$$('.diffsrc').forEach((pre, idx) => {
  const rows = parseDiff(pre.textContent);
  const add = rows.filter(r => r.t === 'a').length, del = rows.filter(r => r.t === 'd').length;
  const box = document.createElement('div');
  box.className = 'diffbox'; box.id = 'diff' + idx; box._rows = rows;
  pre.replaceWith(box); draw(box);
  const card = box.closest('.tool');
  $('.stat', card).innerHTML = \`<span class="ad">+\${add}</span> <span class="dl">-\${del}</span>\`;
  const f = pre.dataset.file;
  (stats[f] ||= { add: 0, del: 0, id: box.id }); stats[f].add += add; stats[f].del += del;
});

/* b) Sidebar dibangun dari DOM transkrip, jadi export tetap satu sumber kebenaran */
const turns = $$('.turn');
const tickClass = { think: 't-think', tool: 't-tool', diff: 't-diff', term: 't-term' };
$('#outline').innerHTML = turns.map(t => {
  const ticks = $$('[data-ev]', t).map(e => \`<i class="\${tickClass[e.dataset.ev]}"></i>\`).join('');
  return \`<li><button data-go="\${t.id}">\${esc(t.dataset.label)}<div class="ticks">\${ticks}</div></button></li>\`;
}).join('');
$('#files').innerHTML = Object.entries(stats).map(([f, s]) =>
  \`<li><a href="#\${s.id}"><span>\${f}</span><span class="n"><span class="ad">+\${s.add}</span> <span class="dl">-\${s.del}</span></span></a></li>\`).join('');

$('#outline').addEventListener('click', e => {
  const b = e.target.closest('[data-go]'); if (!b) return;
  document.getElementById(b.dataset.go).scrollIntoView(); $('#rail').classList.remove('open');
});
$('#files').addEventListener('click', () => $('#rail').classList.remove('open'));

/* scrollspy: tandai turn yang sedang dibaca */
const spy = new IntersectionObserver(es => es.forEach(en => {
  if (en.isIntersecting) $$('#outline button').forEach(b => b.setAttribute('aria-current', b.dataset.go === en.target.id));
}), { rootMargin: '-20% 0px -70% 0px' });
turns.forEach(t => spy.observe(t));

/* c) Kontrol */
$$('#filters input').forEach(cb => cb.addEventListener('change', () => document.body.classList.toggle('hide-' + cb.dataset.f, !cb.checked)));

function setMode(v) {
  split = v; $('#mode').setAttribute('aria-pressed', v); $('#mode').textContent = v ? 'Unified diff' : 'Split diff';
  $$('.diffbox').forEach(draw);
}
$('#mode').onclick = () => setMode(!split);

function toggleTheme() {
  const root = document.documentElement;
  const cur = root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  root.dataset.theme = cur === 'dark' ? 'light' : 'dark';
}
$('#theme').onclick = toggleTheme;
$('#menu').onclick = () => $('#rail').classList.toggle('open');

$('#q').addEventListener('input', e => {
  const y = window.scrollY;
  const q = e.target.value.trim().toLowerCase(); let hit = 0;
  turns.forEach(t => { const m = !q || t.textContent.toLowerCase().includes(q); t.classList.toggle('dim', !m); if (q && m) hit++; });
  $('#count').textContent = q ? hit + ' turn cocok' : '';
  window.scrollTo({ top: y, behavior: 'instant' }); // jangan biarkan halaman bergulir saat mengetik di pencarian
});

document.addEventListener('click', e => {
  const b = e.target.closest('.copy'); if (!b) return;
  try { navigator.clipboard.writeText(b.dataset.cmd).then(() => { b.textContent = 'Disalin'; setTimeout(() => b.textContent = 'Salin', 1200); }); } catch (_) {}
});

document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.matches('input')) {
    if (e.key === 'Escape') {
      e.target.value = '';
      e.target.dispatchEvent(new Event('input', { bubbles: true }));
      e.target.blur();
    }
    return;
  }
  const cur = Math.max(0, turns.findIndex(t => t.getBoundingClientRect().bottom > 120));
  if (e.key === 'j') turns[Math.min(cur + 1, turns.length - 1)].scrollIntoView();
  else if (e.key === 'k') turns[Math.max(cur - 1, 0)].scrollIntoView();
  else if (e.key === 'r') { const ds = $$('details.think'); const open = ds.some(d => !d.open); ds.forEach(d => d.open = open); }
  else if (e.key === 'd') setMode(!split);
  else if (e.key === 't') toggleTheme();
  else if (e.key === '/') { e.preventDefault(); $('#q').focus({ preventScroll: true }); }
});
`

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

async function renderConversation(conv: Conversation, opts: ExportOptions, cwd: string): Promise<string> {
  let turnIndex = 0
  const blocks: string[] = []
  
  // Collect file stats for rail
  const fileStats: Record<string, { add: number; del: number }> = {}
  
  for (const m of conv.messages) {
    turnIndex++
    const isUser = m.role === "user"
    const turnId = `t${turnIndex}`
    const turnLabel = stripHtml(m.items.find(it => it.kind === "text")?.html ?? "").slice(0, 80) || (isUser ? "User" : "Assistant")
    
    // Determine event types in this turn for data-types attribute
    const eventTypes: string[] = []
    for (const it of m.items) {
      if (it.kind === "reasoning") eventTypes.push("think")
      else if (it.kind === "tool") {
        eventTypes.push("tool")
        if (it.tool === "edit" || it.tool === "apply_patch" || it.tool === "write") eventTypes.push("diff")
        if (it.tool === "bash" || it.tool === "grep" || it.tool === "glob") eventTypes.push("term")
      }
    }
    const uniqueTypes = [...new Set(eventTypes)]
    
    const head = `<div class="user"><small>${isUser ? "You" : "Assistant"}, ${localTime(m.created)}</small>${isUser ? (m.items.find(it => it.kind === "text")?.html ?? "") : (m.modelID ? ` · <code>${escapeHtml(m.modelID)}</code>` : "")}</div>`
    
    const items: string[] = []
    for (const it of m.items) {
      if (it.kind === "text") {
        // User text already rendered in .user header; only assistant text goes in .say
        if (!isUser) items.push(`<div class="say markdown">${it.html}</div>`)
      } else if (it.kind === "reasoning") {
        items.push(`<details class="think" data-ev="think"><summary>Reasoning</summary>${it.html}</details>`)
      } else if (it.kind === "tool") {
        const t = it
        const isFileDiff = (t.tool === "edit" || t.tool === "apply_patch") && t.diff !== undefined
        const isWrite = t.tool === "write" && t.content !== undefined
        const isTerm = t.tool === "bash" || t.tool === "shell" || t.tool === "grep" || t.tool === "glob"
        
        let evType = "tool"
        if (isFileDiff || isWrite) evType = "diff"
        else if (isTerm) evType = "term"
        
        const file = t.filePath || t.title || "file"
        const fileDisplay = file.split("/").pop() || file
        const diff = isWrite ? synthesizeWriteDiff(file, t.content as string) : (t.diff as string)
        const dur = t.start && t.end ? formatDur(t.end - t.start) : ""
        const isCompleted = t.status === "completed"
        const isError = t.status === "error"
        // Status badge matching template: st ok / st fail, Indonesian labels
        let statusBadge: string
        if (isError) {
          statusBadge = `<span class="st fail">${escapeHtml(t.error ?? "error")}</span>`
        } else if (isTerm) {
          const exitCode = t.output != null ? "exit 0" : "exit 1"
          statusBadge = `<span class="st ${isCompleted ? "ok" : "fail"}">${exitCode}</span>`
        } else if (isCompleted) {
          statusBadge = t.tool === "read" ? `<span class="st ok">selesai</span>` : `<span class="st ok">diterapkan</span>`
        } else {
          statusBadge = `<span class="st ${t.status}">${escapeHtml(t.status)}</span>`
        }
        
        // For terminal tools, show command in header; for file tools, show file basename
        let headerCode: string
        if (isTerm) {
          try {
            const parsed = typeof t.input === "string" ? JSON.parse(t.input) : t.input
            headerCode = parsed?.command ? String(parsed.command) : String(t.input)
          } catch {
            headerCode = String(t.input)
          }
        } else {
          headerCode = fileDisplay
        }
        
        let toolIcon = "📖"
        if (t.tool === "edit") toolIcon = "✎"
        else if (t.tool === "write") toolIcon = "✎"
        else if (t.tool === "bash" || t.tool === "shell") toolIcon = "▶"
        else if (t.tool === "read") toolIcon = "📖"
        else if (t.tool === "grep") toolIcon = "🔍"
        else if (t.tool === "glob") toolIcon = "📁"
        
        if (isFileDiff || isWrite) {
          // Track file stats for rail
          if (t.additions !== undefined || t.deletions !== undefined) {
            fileStats[file] = { add: t.additions ?? 0, del: t.deletions ?? 0 }
          }
          
          let extra = ""
          if (t.status === "error") {
            extra = `<pre class="term" style="max-height:0;padding:0;margin:0">${escapeHtml(t.error ?? t.output ?? "")}</pre>`
          } else if (t.output != null && t.output !== "") {
            const oh = await highlightPlainAsync(t.output)
            extra = `<pre class="term">${oh}</pre>`
          }
          items.push(
            `<section class="tool" data-ev="${evType}">` +
              `<header><span>${toolIcon}</span><b>${escapeHtml(t.tool)}</b><code>${escapeHtml(headerCode)}</code><span class="sp"></span><span class="stat"></span><span class="view"></span>${statusBadge}${dur ? `<span>${dur}</span>` : ""}</header>` +
              `<pre class="diffsrc" data-file="${escapeHtml(file)}">${escapeHtml(diff)}</pre>` +
              `${extra}` +
            `</section>`
          )
          continue
        }
        
        let body = ""
        if (isTerm) {
          // Terminal: copy button in header, input + output in pre.term
          const copyBtn = `<button class="btn copy" data-cmd="${escapeHtml(headerCode)}">Salin</button>`
          const termIn = headerCode && headerCode.trim()
            ? `<pre class="term" style="max-height:0;padding:0;margin:0"><span class="cmd">$ </span>${escapeHtml(headerCode.trim())}</pre>`
            : `<pre class="term" style="max-height:0;padding:0;margin:0"></pre>`
          const termOut = t.output != null && t.output !== ""
            ? `<pre class="term">${await highlightPlainAsync(t.output)}</pre>`
            : `<pre class="term" style="max-height:0;padding:0;margin:0"></pre>`
          body = termIn + termOut
          // Insert copy button before status badge in header (rebuild header)
          items.push(
            `<section class="tool" data-ev="${evType}">` +
              `<header><span>${toolIcon}</span><b>${escapeHtml(t.tool)}</b><code>${escapeHtml(headerCode)}</code><span class="sp"></span>${copyBtn}${statusBadge}${dur ? `<span>${dur}</span>` : ""}</header>` +
              body +
            `</section>`
          )
        } else if (t.tool === "read") {
          // Read tool: empty term placeholder
          items.push(
            `<section class="tool" data-ev="${evType}">` +
              `<header><span>${toolIcon}</span><b>${escapeHtml(t.tool)}</b><code>${escapeHtml(headerCode)}</code><span class="sp"></span>${statusBadge}${dur ? `<span>${dur}</span>` : ""}</header>` +
              `<pre class="term" style="max-height:0;padding:0;margin:0"></pre>` +
            `</section>`
          )
        } else {
          // Other tools (grep, glob, etc.): show input as tool-input
          body = `<pre class="tool-input">${await highlightPlainAsync(t.input)}</pre>`
          const atts: string[] = []
          for (const f of t.attachments) atts.push(await renderFileItem(f, opts, cwd))
          for (const a of atts) body += a
          if (t.status === "error") {
            body += `<pre class="term">${escapeHtml(t.error ?? t.output ?? "")}</pre>`
          } else if (t.output != null && t.output !== "") {
            const html = await highlightPlainAsync(t.output)
            body += `<pre class="term">${html}</pre>`
          }
          items.push(
            `<section class="tool" data-ev="${evType}">` +
              `<header><span>${toolIcon}</span><b>${escapeHtml(t.tool)}</b><code>${escapeHtml(headerCode)}</code><span class="sp"></span>${statusBadge}${dur ? `<span>${dur}</span>` : ""}</header>` +
              body +
            `</section>`
          )
        }
      } else if (it.kind === "file") {
        items.push(await renderFileItem(it, opts, cwd))
      } else if (it.kind === "annotation") {
        items.push(`<footer class="sum">${escapeHtml(it.text)}</footer>`)
      }
    }
    if (m.error) items.push(`<footer class="sum">error: ${escapeHtml(m.error)}</footer>`)
    
    blocks.push(`<article class="turn" id="${turnId}" data-label="${escapeHtml(turnLabel)}" data-types="${uniqueTypes.join(" ")}">${head}${items.join("")}</article>`)
  }
  return blocks.join("\n")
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

export async function renderDocument(conv: Conversation, opts: ExportOptions, cwd: string): Promise<string> {
  const meta = conv.meta
  const title = `${meta.title} — opencode export`
  const body = await renderConversation(conv, opts, cwd)
  const modelNote = meta.model ? `${meta.model.providerID}/${meta.model.id}` : "opencode"
  const footer =
    `Generated ${localTime(Date.now())} by opencode export_session · ${conv.stats.messages} messages · ` +
    `${conv.stats.tools} tool calls · model ${escapeHtml(modelNote)}`
  
  const initialTheme = opts.theme === "light" || opts.theme === "dark" ? opts.theme : "auto"
  const redactionBanner = conv.stats.redactions > 0 && redactionEnabled(opts)
    ? `<div class="redact-banner"><strong>Redacted:</strong> ${conv.stats.redactions} value${conv.stats.redactions === 1 ? "" : "s"} hidden from this export. Re-export with <code>--no-redact</code> to include them.</div>`
    : ""
  
  // Google Fonts links from template.html
  const fonts = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,400;6..72,600&family=JetBrains+Mono:wght@400;600&display=swap">`
  
  return `<!doctype html>
<html lang="en" data-theme-initial="${initialTheme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)}</title>
${fonts}
<style>${CSS}</style>
</head>
<body>

<aside class="rail" id="rail" aria-label="Navigasi sesi">
  <h1>${escapeHtml(meta.title)}</h1>
  <p class="meta">${localTime(meta.created)}. Model ${escapeHtml(modelNote)}, ${conv.stats.messages} turn, ${conv.stats.tools} aksi.</p>
  <h2>Alur sesi</h2>
  <ul class="ol" id="outline"></ul>
  <h2>Tampilkan</h2>
  <div class="filters" id="filters">
    <label><input type="checkbox" data-f="think" checked> <span class="ad" style="color:var(--think)">■</span> Reasoning</label>
    <label><input type="checkbox" data-f="tool" checked> <span style="color:var(--tool)">■</span> Aksi tool</label>
    <label><input type="checkbox" data-f="diff" checked> <span style="color:var(--diffc)">■</span> Perubahan file</label>
    <label><input type="checkbox" data-f="term" checked> <span style="color:var(--termc)">■</span> Terminal</label>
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
${body}
  </div>
</main>

<script>${JS}</script>
</body>
</html>
`
}

/* ---------------------------- JSON writer -------------------------------- */

export type JsonFile = { path: string; additions: number; deletions: number }

export type JsonExport = {
  meta: {
    title: string
    model: string | null
    directory: string
    created: string
    updated: string
    tokens: { input: number; output: number; reasoning: number }
    cost: number
  }
  messages: Array<{
    index: number
    role: string
    timestamp: string
    items: Array<Record<string, unknown>>
  }>
  stats: { turns: number; tools: number; files: number }
  files: JsonFile[]
}

const EXPORT_FILE_TOOLS = ["edit", "write", "apply_patch"]

function isoTime(ts: number): string {
  try {
    return new Date(ts).toISOString()
  } catch {
    return String(ts)
  }
}

function diffCounts(diff: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of diff.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions++
    else if (line.startsWith("-") && !line.startsWith("---")) deletions++
  }
  return { additions, deletions }
}

function contentLines(content: string): number {
  const lines = content.replace(/\r/g, "").split("\n")
  if (lines.length && lines[lines.length - 1] === "") lines.pop()
  return lines.length
}

/** Unique file paths touched by edit/write tools, with summed additions/deletions. */
export function collectJsonFiles(conv: Conversation): JsonFile[] {
  const files = new Map<string, { additions: number; deletions: number }>()
  const add = (filePath: string, additions: number, deletions: number) => {
    const existing = files.get(filePath) ?? { additions: 0, deletions: 0 }
    existing.additions += additions
    existing.deletions += deletions
    files.set(filePath, existing)
  }

  for (const message of conv.messages) {
    for (const item of message.items) {
      if (item.kind !== "tool" || !EXPORT_FILE_TOOLS.includes(item.tool)) continue
      if (item.fileStats?.length) {
        for (const entry of item.fileStats) add(entry.path, entry.additions, entry.deletions)
        continue
      }
      if (!item.filePath) continue
      const counts = item.diff ? diffCounts(item.diff) : { additions: 0, deletions: 0 }
      const additions = item.additions ?? (item.content !== undefined ? contentLines(item.content) : counts.additions)
      const deletions = item.deletions ?? counts.deletions
      add(item.filePath, additions, deletions)
    }
  }
  return [...files.entries()].map(([filePath, counts]) => ({ path: filePath, ...counts }))
}

function jsonToolInput(item: ToolRender): unknown {
  if (item.inputData !== undefined) return item.inputData
  try {
    return JSON.parse(item.input)
  } catch {
    return item.input
  }
}

function jsonItem(item: ItemRender, includeFiles: boolean): Record<string, unknown> {
  if (item.kind === "text") {
    return { kind: "text", text: item.text, html: item.html }
  }
  if (item.kind === "reasoning") {
    return { kind: "reasoning", text: item.text, html: item.html }
  }
  if (item.kind === "tool") {
    return {
      kind: "tool",
      name: item.tool,
      status: item.status,
      duration: item.start !== undefined && item.end !== undefined ? item.end - item.start : null,
      input: jsonToolInput(item),
      output: item.output ?? null,
      diff: item.diff ?? null,
      attachments: item.attachments.map((a) => ({
        mime: a.mime ?? null,
        filename: a.filename ?? null,
        url: a.url ?? null,
        ...(includeFiles && a.dataUri ? { dataUri: a.dataUri } : {}),
      })),
    }
  }
  if (item.kind === "file") {
    return {
      kind: "file",
      mime: item.mime ?? null,
      filename: item.filename ?? null,
      url: item.url ?? null,
      ...(includeFiles && item.dataUri ? { dataUri: item.dataUri } : {}),
    }
  }
  return { kind: "annotation", text: item.text }
}

/** Render the canonical JSON archive. Reasoning is included unless explicitly disabled. */
export function renderJson(conv: Conversation, opts: ExportOptions = {}): string {
  const includeReasoning = opts.includeReasoning !== false
  const includeFiles = opts.includeFiles !== false

  const messages = conv.messages.map((message, index) => ({
    index,
    role: message.role,
    timestamp: isoTime(message.created),
    items: message.items
      .filter((item) => includeReasoning || item.kind !== "reasoning")
      .map((item) => jsonItem(item, includeFiles)),
  }))

  const toolCount = messages.reduce(
    (sum, message) => sum + message.items.filter((item) => item.kind === "tool").length,
    0,
  )
  const files = collectJsonFiles(conv)

  const json: JsonExport = {
    meta: {
      title: conv.meta.title,
      model: conv.meta.model ? `${conv.meta.model.providerID}/${conv.meta.model.id}` : null,
      directory: conv.meta.directory,
      created: isoTime(conv.meta.created),
      updated: isoTime(conv.meta.updated),
      tokens: {
        input: conv.meta.tokens.input,
        output: conv.meta.tokens.output,
        reasoning: conv.meta.tokens.reasoning,
      },
      cost: conv.meta.cost,
    },
    messages,
    stats: { turns: messages.length, tools: toolCount, files: files.length },
    files,
  }

  return JSON.stringify(json, null, 2)
}

/* ---------------------------- Markdown writer ----------------------------- */

function clockTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
}

/** Keep a title literal when it contains Markdown punctuation. */
function mdInline(text: string): string {
  return text.replace(/([\\`*_{}[\]()#+.!<>|])/g, "\\$1")
}

function mdRedact(text: string, opts: ExportOptions, scope: "all" | "tool"): string {
  if (!redactionEnabled(opts)) return text
  return applyRedaction(text, scope).text
}

function mdStatus(status: string): string {
  if (status === "completed" || status === "success") return "ok"
  if (status === "error" || status === "failed" || status === "failure") return "error"
  return status || "pending"
}

/** Longest backtick run inside the body, so fenced blocks never close early. */
function mdFence(language: string, body: string): string {
  const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length))
  const fence = "`".repeat(Math.max(3, longest + 1))
  return `${fence}${language}\n${body}\n${fence}`
}

function mdToolJson(item: ToolRender, opts: ExportOptions): string {
  const payload: Record<string, unknown> = {
    input: jsonToolInput(item),
    output: item.output ?? null,
  }
  if (item.error) payload.error = item.error
  const safe = redactionEnabled(opts) ? redactValue(payload) : payload
  return typeof safe === "string" ? safe : JSON.stringify(safe, null, 2)
}

function mdFileLine(item: FileRender, includeFiles: boolean): string {
  const name = item.filename || item.url || "attachment"
  if (includeFiles && item.dataUri && item.mime?.startsWith("image/")) return `![${name}](${item.dataUri})`
  if (item.url && /^https?:\/\//i.test(item.url)) return `- [${name}](${item.url})`
  return `- ${name}${item.mime ? ` (${item.mime})` : ""}`
}

/** Human-readable Markdown archive. Works on the same normalized (and already
 *  redacted) conversation as the HTML/JSON renderers. */
export function renderMarkdown(conv: Conversation, opts: ExportOptions = {}, filePath?: string): string {
  const meta = conv.meta
  const includeReasoning = opts.includeReasoning !== false
  const includeFiles = opts.includeFiles !== false
  const modelNote = meta.model ? `${meta.model.providerID}/${meta.model.id}` : "opencode"
  const lines: string[] = []

  lines.push(`# ${mdInline(meta.title.replace(/\s*\n\s*/g, " "))}`)
  lines.push("")
  lines.push(`**Model:** ${modelNote}  **Directory:** ${meta.directory || "."}`)
  lines.push(`**Created:** ${isoTime(meta.created)}  **Updated:** ${isoTime(meta.updated)}`)
  lines.push(`**Tokens:** ${formatTokens(meta.tokens.input)} in · ${formatTokens(meta.tokens.output)} out  **Cost:** ${formatCost(meta.cost)}`)
  lines.push("")
  lines.push("---")
  lines.push("")

  let turnNo = 0
  for (const message of conv.messages) {
    turnNo++
    lines.push(`## ${turnNo} · ${message.role || "assistant"} · ${clockTime(message.created)}`)
    lines.push("")

    for (const item of message.items) {
      if (item.kind === "reasoning") {
        if (!includeReasoning) continue
        lines.push("> **Reasoning**")
        for (const line of mdRedact(item.text, opts, "all").split("\n")) lines.push(`> ${line}`)
        lines.push("")
      } else if (item.kind === "text") {
        lines.push(mdRedact(item.text, opts, "all"))
        lines.push("")
      } else if (item.kind === "tool") {
        const duration =
          item.start !== undefined && item.end !== undefined ? Math.max(0, item.end - item.start) : 0
        const status = mdStatus(item.status)
        lines.push(`### Tool: ${item.tool} (${status}, ${duration}ms)`)
        lines.push("")

        const diff =
          item.diff ??
          (item.tool === "write" && item.content !== undefined
            ? synthesizeWriteDiff(item.filePath || item.title || "file", item.content)
            : undefined)
        if (diff) {
          lines.push(mdFence("diff", mdRedact(diff, opts, "tool")))
        } else {
          lines.push(mdFence("json", mdToolJson(item, opts)))
        }
        lines.push("")
        for (const attachment of item.attachments) {
          lines.push(mdFileLine(attachment, includeFiles))
          lines.push("")
        }
      } else if (item.kind === "file") {
        lines.push(mdFileLine(item, includeFiles))
        lines.push("")
      } else if (item.kind === "annotation") {
        lines.push(`*${mdRedact(item.text, opts, "all")}*`)
        lines.push("")
      }
    }

    if (message.error) {
      lines.push(`> **Error:** ${mdRedact(message.error, opts, "all")}`)
      lines.push("")
    }
  }

  const files = collectJsonFiles(conv)
  lines.push("---")
  lines.push("")
  lines.push("## Files changed")
  if (files.length) {
    for (const file of files) lines.push(`- \`${file.path}\` (+${file.additions} −${file.deletions})`)
  } else {
    lines.push("_No file changes._")
  }
  lines.push("")

  const htmlName =
    filePath && /\.md$/i.test(filePath)
      ? path.basename(filePath.replace(/\.md$/i, ".html"))
      : `${filenameBase(meta.title)}.html`
  lines.push("---")
  lines.push("")
  lines.push(`> Exported by opencode-export-session — open \`${htmlName}\` for interactive view`)

  return `${lines.join("\n")}\n`
}

/* ---------------------------- Shell writer --------------------------------- */

export function expandHome(value: string, home = os.homedir()): string {
  if (value === "~") return home
  if (value.startsWith("~/") || value.startsWith("~\\")) return path.join(home, value.slice(2))
  return value
}

export type ExportFormat = "html" | "md" | "json"

const FORMAT_EXT: Record<ExportFormat, string> = { html: "html", md: "md", json: "json" }
const EXT_FORMAT: Record<string, ExportFormat> = {
  ".html": "html",
  ".htm": "html",
  ".md": "md",
  ".markdown": "md",
  ".json": "json",
}

/** Canonicalise the `--format` list; defaults to html and drops duplicates. */
export function parseFormats(format?: string): ExportFormat[] {
  const requested = format ? format.split(",").map((f) => f.trim().toLowerCase()).filter(Boolean) : ["html"]
  const formats: ExportFormat[] = []
  for (const raw of requested) {
    const value: ExportFormat | undefined =
      raw === "html" || raw === "export-html" ? "html" :
      raw === "md" || raw === "markdown" ? "md" :
      raw === "json" ? "json" :
      undefined
    if (!value) throw new Error(`Unknown format: ${raw}`)
    if (!formats.includes(value)) formats.push(value)
  }
  return formats.length ? formats : ["html"]
}

/** Safe filename stem that keeps the author's capitalisation (`Test`, not `test`). */
function filenameBase(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
  return cleaned || "session"
}

function defaultBase(meta: SessionMeta): string {
  return `${filenameBase(meta.title) || `session-${meta.id.slice(-8)}`}-${stamp()}`
}

/** Map every requested format to `<base>.<format-extension>`. */
function formatPaths(basePath: string, formats: ExportFormat[]): Record<ExportFormat, string> {
  return Object.fromEntries(formats.map((format) => [format, `${basePath}.${FORMAT_EXT[format]}`])) as Record<
    ExportFormat,
    string
  >
}

function defaultOutput(cwd: string, meta: SessionMeta, formats: ExportFormat[]): Record<ExportFormat, string> {
  const base = defaultBase(meta)
  const directory = path.join(cwd || process.cwd(), "exports")
  return formatPaths(path.join(directory, base), formats)
}

async function resolveOutputs(
  opts: ExportOptions,
  cwd: string,
  meta: SessionMeta,
  formats: ExportFormat[],
): Promise<Record<ExportFormat, string>> {
  if (!opts.output) return defaultOutput(cwd, meta, formats)

  const explicitDirectory = /[\\/]$/.test(opts.output)
  const target = path.resolve(cwd, expandHome(opts.output))
  const stats = await fs.stat(target).catch(() => undefined)
  const base = defaultBase(meta)

  if (explicitDirectory || stats?.isDirectory()) return formatPaths(path.join(target, base), formats)

  const ext = path.extname(target).toLowerCase()
  const known = EXT_FORMAT[ext]

  if (stats) {
    if (formats.length === 1 && known === formats[0]) return { [formats[0]]: target } as Record<ExportFormat, string>
    if (known) return formatPaths(target.slice(0, target.length - path.extname(target).length), formats)
    return formatPaths(target, formats)
  }

  if (known) {
    if (formats.length === 1 && known === formats[0]) return { [formats[0]]: target } as Record<ExportFormat, string>
    return formatPaths(target.slice(0, target.length - path.extname(target).length), formats)
  }

  // A bare missing path is a base name for json/multi-format exports, but keeps
  // the historical "missing dir" behaviour for a single HTML export.
  if (formats.length === 1 && formats[0] === "html") return formatPaths(path.join(target, base), ["html"])
  return formatPaths(target, formats)
}

/* ----------------- 8. V2 message normalization ---------------------- */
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
  const { output: contentOutput, attachments } = toolContent(st)
  // Also include st.output directly (for terminal tools like bash)
  const directOutput = typeof st.output === "string" ? st.output : undefined
  const output = directOutput ?? contentOutput
  if (status === "completed") {
    return {
      tool: name,
      state: { status, input: st.input ?? {}, output, title: st.title, metadata: st.metadata, attachments },
      attachments,
    }
  }
  if (status === "error") {
    const err = st.error
    const message = typeof err === "string" ? err : (err?.data?.message ?? err?.message ?? JSON.stringify(err ?? null))
    return {
      tool: name,
      state: { status, input: st.input ?? {}, error: message, output: output || undefined, attachments },
      attachments,
    }
  }
  return { tool: name, state: { status: "pending", input: st?.input ?? {}, attachments }, attachments }
}

export function normalizeV2Messages(messages: any[]): Array<{ info: V2Info; parts: V2Part[] }> {
  const out: Array<{ info: V2Info; parts: V2Part[] }> = []
  for (const m of messages ?? []) {
    if (!m || typeof m !== "object") continue
    // Already legacy-shaped (e.g. fixtures / tests) — pass through.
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
          const st = { ...c.state, ...(c.metadata ? { metadata: c.metadata } : {}) }
          const t = toolStateToLegacy(String(c.name ?? "tool"), st)
          parts.push({ type: "tool", tool: t.tool, state: t.state, attachments: t.attachments })
        } else if (c) parts.push({ type: String(c.type ?? "unknown").replace(/-/g, " ") })
      }
      if (m.finish) parts.push({ type: "step-finish", tokens: m.tokens ?? {}, cost: m.cost })
      out.push({ info, parts })
    }
    // Other V2 message kinds (system, compaction, idle, …) carry no
    // exportable content — skip them.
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
): Promise<{ file: string; files: string[]; htmlSize: number; bytes: number; conversation: Conversation }> {
  const check = () => {
    if (signal?.aborted) throw new DOMException("Export aborted", "AbortError")
  }

  const formats = parseFormats(opts.format)

  check()
  const session = await ctx.session.get({ sessionID })
  check()
  const rawMessages = await resolveSessionMessages(ctx, sessionID, fullHistory)

  const cwd = ctx.location?.directory || process.cwd()
  const sessionForMeta = { ...(session ?? {}), id: session?.id ?? sessionID, directory: session?.directory ?? cwd }
  check()
  const conversation = await loadConversation(
    sessionForMeta,
    normalizeV2Messages(rawMessages),
    { ...opts, includeReasoning: opts.includeReasoning !== false },
    signal,
  )
  check()

  const outputs = await resolveOutputs(opts, cwd, conversation.meta, formats)
  const html = formats.includes("html") ? await renderDocument(conversation, opts, cwd) : ""
  const json = formats.includes("json") ? renderJson(conversation, opts) : ""
  const md = formats.includes("md") ? renderMarkdown(conversation, opts, outputs.md) : ""
  const bodies: Record<ExportFormat, string> = { html, json, md }

  for (const format of formats) {
    check()
    const file = outputs[format]
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, bodies[format], "utf-8")
  }

  const files = formats.map((format) => outputs[format])
  const primary = formats.includes("html") ? "html" : formats[0]
  return {
    file: outputs[primary],
    files,
    htmlSize: Buffer.byteLength(html),
    bytes: formats.reduce((sum, format) => sum + Buffer.byteLength(bodies[format]), 0),
    conversation,
  }
}

const EXPORT_STATUS_FILE = ".export-session.json"

type ExportStatus =
  | { status: "running"; started: number }
  | { status: "done"; started: number; file: string; files?: string[]; messages?: number; tools?: number }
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

/* -------------------------- 9. plugin export ------------------------------ */

export const EXPORT_TOOL_NAMES = ["export_session", "export_html"]

export default Plugin.define({
  id: "export-session",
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
            includeReasoning: { type: "boolean", description: "Include collapsed reasoning/thinking blocks (default false)" },
            includeFiles: { type: "boolean", description: "Embed local file/image attachments as data URIs (default true)" },
            redact: { type: "boolean", description: "Redact obvious secrets (API keys, tokens, {env:VAR} refs); default true" },
            title: { type: "string", description: "Override the title shown in the report header" },
            format: { type: "string", description: "Comma-separated formats: html, md, json (default html)" },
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
          const { file, files, bytes, conversation } = await exportCurrentSessionV2(ctx, context.sessionID, opts, context.signal)
          const s = conversation.stats
          const rel = file.startsWith(directory) ? file.slice(directory.length) : file
          const written = files.length === 1 ? file : files.join("\n")
          const text =
            `Exported conversation "${conversation.meta.title}" to:\n${written}\n\n` +
            `${s.messages} messages · ${s.tools} tool calls · ${s.errors} errors` +
            (bytes ? ` · ${(bytes / 1024).toFixed(1)} KiB` : "") +
            (s.reasoning ? ` · ${s.reasoning} reasoning block(s)` : "") +
            (s.redactions > 0 ? ` · ${s.redactions} value(s) redacted` : "") +
            `\n\nOpen it with \`open "${rel}"\``
          return {
            content: text,
            metadata: {
              file,
              files,
              size: bytes,
              messages: s.messages,
              tools: s.tools,
              errors: s.errors,
              redactions: s.redactions,
            },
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
            const { file, files, conversation } = await exportCurrentSessionV2(ctx, sessionID, opts)
            await writeExportStatus(cwd, {
              status: "done",
              started,
              file,
              files,
              messages: conversation.stats.messages,
              tools: conversation.stats.tools,
            })
            if (opts.open !== false && parseFormats(opts.format).includes("html")) openReport(file)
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