import { Plugin } from "@opencode/plugin"
import * as path from "node:path"
import { promises as fs } from "node:fs"
import { openReport } from "./open-report"

/* ============================================================================
 * export_html: export the current opencode conversation to a single, portable,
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
}

type ItemRender =
  | { kind: "text"; role: string; html: string }
  | { kind: "reasoning"; html: string }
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

const EXPORT_PROMPT_MARKERS = ["offline-portable HTML report", "`export_html`"]

/** True when a user text part is our own /export-html slash-command prompt. */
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

    const isExportTurn = parts.some((p) => p && p.type === "tool" && p.tool === "export_html")

    for (const part of parts) {
      const t = part?.type
      if (t === "step-start") continue

      if (t === "tool") {
        if (part.tool === "export_html") continue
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
          output: outputText,
          error: status === "error" ? outputText : undefined,
          start: st.time?.start,
          end: st.time?.end,
          attachments,
          diff: diffText,
          filePath,
          content: contentText,
          additions,
          deletions,
        })
      } else if (t === "reasoning") {
        statReasoning++
        if (opts.includeReasoning) {
          const rt = redact ? applyRedaction(rawText(part.text), "all") : { text: rawText(part.text), count: 0 }
          redactions += rt.count
          items.push({ kind: "reasoning", html: await markdownToHtml(rt.text) })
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
        items.push({ kind: "text", role: info.role || "assistant", html: await markdownToHtml(tt.text) })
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
:root {
  --bg:#ffffff; --bg-soft:#f6f7f9; --fg:#1f2328; --muted:#6b7280;
  --border:#e5e7eb; --accent:#2563eb; --accent-weak:#eef2ff;
  --user-bg:#eef2ff; --user-border:#dbe3ff; --assistant-bg:#ffffff;
  --tool-bg:#f8fafc; --reason-bg:#fffbeb;
  --code-bg:#0f1419; --code-fg:#e6edf3;
  --error-bg:#fef2f2; --error-fg:#b91c1c; --ok:#15803d; --warn:#b45309;
}
:root[data-theme="dark"] {
  --bg:#0d1117; --bg-soft:#161b22; --fg:#e6edf3; --muted:#9198a1;
  --border:#30363d; --accent:#3b82f6; --accent-weak:#1f2733;
  --user-bg:#1f2733; --user-border:#2d3b4f; --assistant-bg:#161b22;
  --tool-bg:#161b22; --reason-bg:#2b2311;
  --code-bg:#0b0e12; --code-fg:#e6edf3;
  --error-bg:#2a1518; --error-fg:#f87171; --ok:#4ade80; --warn:#fbbf24;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0; background: var(--bg); color: var(--fg);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.55; font-size: 15px;
}
.wrap { width: 90%; max-width: 90%; margin: 0 auto; padding: 24px 20px 64px; }
header.chat-header { border-bottom: 1px solid var(--border); padding-bottom: 18px; margin-bottom: 22px; }
.chat-header-top { display: flex; align-items: flex-start; gap: 12px; justify-content: space-between; }
h1 { font-size: 1.45rem; margin: 0 0 4px; line-height: 1.2; word-break: break-word; }
.sub { color: var(--muted); font-size: 0.85rem; }
.theme-btn {
  flex: 0 0 auto; display:inline-flex; align-items:center; gap:6px;
  background: var(--bg-soft); color: var(--fg); border:1px solid var(--border);
  border-radius: 999px; padding: 6px 12px; cursor: pointer; font-size: 0.8rem;
}
.theme-btn svg { width: 14px; height: 14px; }
.theme-btn .moon { display:none }
:root[data-theme="dark"] .theme-btn .moon { display:inline }
:root[data-theme="dark"] .theme-btn .sun { display:none }
.meta-grid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px 16px; margin: 14px 0 0; font-size: 0.82rem;
}
.meta-grid dt { color: var(--muted); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; margin: 0; }
.meta-grid dd { margin: 2px 0 0; word-break: break-word; }
.redact-banner {
  margin-top: 14px; padding: 10px 14px; border: 1px solid var(--border);
  background: var(--reason-bg); border-radius: 10px; font-size: 0.82rem;
}
.chat { display: flex; flex-direction: column; gap: 20px; }
.turn { border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; overflow-wrap: break-word; word-break: break-word; min-width: 0; max-width: 100%; }
.turn-user { background: var(--user-bg); border-color: var(--user-border); overflow-wrap: break-word; word-break: break-word; min-width: 0; max-width: 100%; }
.turn-assistant { background: var(--assistant-bg); }
.turn-head {
  display:flex; align-items:baseline; gap:10px; flex-wrap:wrap;
  font-size: 0.75rem; color: var(--muted); margin-bottom: 8px;
}
.turn-name { font-weight: 600; color: var(--fg); font-size: 0.8rem; }
.markdown { overflow-wrap: break-word; word-break: break-word; min-width: 0; max-width: 100%; }
.markdown p, .markdown li, .markdown dd, .markdown dt, .markdown td, .markdown th { overflow-wrap: anywhere; word-break: break-word; }
.markdown > :first-child { margin-top: 0; }
.markdown > :last-child { margin-bottom: 0; }
.markdown h1,.markdown h2,.markdown h3,.markdown h4,.markdown h5,.markdown h6 { line-height:1.25; margin:1.1em 0 .5em; }
.markdown a { color: var(--accent); }
.markdown blockquote { margin:.6em 0; padding:.1em 1em; color:var(--muted); border-left:3px solid var(--border); }
.markdown table { border-collapse: collapse; margin:.6em 0; font-size:.9em; display:block; overflow-x:auto; }
.markdown th,.markdown td { border:1px solid var(--border); padding:5px 9px; }
.markdown hr { border:0; border-top:1px solid var(--border); margin:1em 0; }
.markdown img { max-width:100%; border-radius:8px; }
.markdown ul,.markdown ol { padding-left:1.4em; }
.markdown li+li { margin-top:2px; }
.markdown input[type=checkbox] { margin-right:4px; }
code {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 0.85em;
}
:not(pre) > code {
  background: var(--bg-soft); color: var(--fg);
  padding: 2px 5px; border-radius: 4px; border: 1px solid var(--border);
  word-break: break-word; overflow-wrap: anywhere;
}
pre code {
  background: transparent; color: inherit; padding: 0; border: 0; border-radius: 0;
  font-size: inherit; word-break: normal; white-space: pre;
}
.markdown pre, .codewrap pre {
  background: var(--code-bg); color: var(--code-fg); border-radius: 10px;
  padding: 12px 14px; overflow-x: auto; font-size: 0.82em; line-height: 1.5;
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  margin: .7em 0; white-space: pre;
  max-width: 100%;
}
.codewrap { position: relative; margin: .7em 0; min-width: 0; max-width: 100%; }
.codewrap pre { margin: 0; }
.copy-btn {
  position:absolute; top:8px; right:8px; padding:3px 9px; font-size:0.72rem;
  border:1px solid var(--border); border-radius:6px; background: var(--bg-soft); color: var(--fg);
  cursor: pointer; opacity:.85; z-index: 1;
}
.copy-btn:hover { opacity: 1; }
.copy-btn.copied { color: var(--ok); }
.codewrap pre { padding-top: 34px; }
details.toolcard {
  border:1px solid var(--border); border-radius:10px; background: var(--tool-bg);
  margin: .6em 0; overflow: hidden;
}
details.toolcard summary {
  cursor:pointer; list-style:none; display:flex; align-items:center; gap:8px; flex-wrap:wrap;
  padding: 8px 12px; font-size: 0.8rem; user-select: none;
}
details.toolcard summary::-webkit-details-marker { display:none; }
details.toolcard summary:hover { background: var(--bg-soft); }
.tool-arrow { color: var(--muted); font-size:.7rem; transition: transform .12s; }
details[open] > summary .tool-arrow { transform: rotate(90deg); }
.tool-name { font-weight:600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.tool-cmd { color: var(--muted); font-family: ui-monospace, Menlo, Consolas, monospace; font-size:0.78em; max-width: 55ch; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.tool-meta { margin-left:auto; font-size:0.72rem; color: var(--muted); }
.tool-status { font-weight:600; font-size:0.72rem; }
.tool-status.completed { color: var(--ok); }
.tool-status.running, .tool-status.pending { color: var(--warn); }
.tool-status.error { color: var(--error-fg); }
.tool-body { padding: 4px 12px 12px; font-size: 0.82rem; min-width: 0; }
.tool-row { min-width: 0; max-width: 100%; }
.tool-row + .tool-row { margin-top: 10px; }
.tool-lbl { font-size:0.68rem; text-transform:uppercase; letter-spacing:.05em; color:var(--muted); margin-bottom:4px; }
pre.tool-input {
  margin:0; white-space: pre; overflow-x: auto; max-width: 100%; font-size:.8em; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  background: var(--bg-soft); border:1px solid var(--border); border-radius:8px; padding:8px 10px; color: var(--fg);
}
pre.tool-input span.hljs { color: inherit; }
.tool-input-wrap pre.tool-input { padding-top: 34px; }
details.tool-error { border:1px solid var(--error-fg); border-radius:8px; overflow:hidden; margin-top:8px; }
details.tool-error summary { cursor:pointer; padding:6px 10px; font-size:.72rem; color: var(--error-fg); background: var(--error-bg); font-weight:600; }
details.tool-error pre { margin:0; padding:8px 10px; white-space: pre; overflow-x: auto; max-width: 100%; font-size:.8em; font-family: ui-monospace, Menlo, Consolas, monospace; background: var(--error-bg); }
details.reasoning {
  border-left:3px solid var(--warn); border-radius:0 8px 8px 0; background: var(--reason-bg);
  padding: 8px 12px; margin: .6em 0; font-size: 0.85rem; color: var(--muted);
}
details.reasoning summary { cursor:pointer; font-weight:600; font-size:.75rem; text-transform:uppercase; letter-spacing:.05em; }
details.reasoning .markdown { font-size:.9em; }
.annotation { font-size: 0.72rem; color: var(--muted); margin-top: 6px; font-style: italic; }
.file-row {
  display:flex; align-items:center; gap:8px; margin:.5em 0; padding:8px 10px;
  border:1px dashed var(--border); border-radius:8px; font-size:0.8rem; color:var(--muted);
}
.file-row a { color: var(--accent); text-decoration: none; }
.file-row img { max-height: 220px; max-width:100%; border-radius:6px; }
.errbar { color: var(--error-fg); font-size:.78rem; margin-top:6px; }
footer.chat-footer { margin-top: 40px; padding-top: 14px; border-top: 1px solid var(--border); color: var(--muted); font-size: 0.78rem; }
/* highlight.js dark theme (github-dark-ish), used for code blocks + tool output */
.hljs { color: var(--code-fg); }
.hljs-doctag,.hljs-keyword,.hljs-meta .hljs-keyword,.hljs-template-tag,.hljs-template-variable,.hljs-type,.hljs-variable.language_ { color:#ff7b72; }
.hljs-title,.hljs-title.class_,.hljs-title.class_.inherited__,.hljs-title.function_ { color:#d2a8ff; }
.hljs-attr,.hljs-attribute,.hljs-literal,.hljs-meta,.hljs-number,.hljs-operator,.hljs-variable,.hljs-selector-attr,.hljs-selector-class,.hljs-selector-id { color:#79c0ff; }
.hljs-string,.hljs-regexp,.hljs-addition { color:#a5d6ff; }
.hljs-built_in,.hljs-symbol,.hljs-bullet { color:#ffa657; }
.hljs-comment,.hljs-code,.hljs-formula { color:#8b949e; font-style: italic; }
.hljs-name,.hljs-quote,.hljs-selector-tag,.hljs-selector-pseudo { color:#7ee787; }
.hljs-subst { color:#c9d1d9; }
.hljs-emphasis { font-style: italic; }
.hljs-strong { font-weight: 600; }
/* split diff */
.edit-diff {
  margin: .6em 0;
  border: 1px solid var(--border); border-radius: 10px;
  overflow: hidden; background: var(--code-bg); color: var(--code-fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .78rem;
  min-width: 0; max-width: 100%;
}
.edit-diff-header {
  display: flex; align-items: center; gap: 8px;
  padding: 6px 10px; background: var(--bg-soft);
  border-bottom: 1px solid var(--border); color: var(--fg);
}
.edit-diff-header .edit-icon { color: var(--muted); }
.edit-diff-header .edit-tool { font-weight: 600; }
.edit-diff-header .edit-file {
  color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;
}
.diff-split { max-width: 100%; }
.diff-split-summary { display: flex; gap: 8px; font-weight: 600; }
.diff-add-count { color: #3fb950; }
.diff-remove-count { color: #f85149; }
.diff-hunk {
  padding: 4px 12px; color: #58a6ff;
  background: rgba(56, 139, 253, .10);
  border-bottom: 1px solid var(--border);
  font-size: .75rem;
}
.diff-split-container {
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 100%;
  background: var(--code-bg);
}
.diff-pane {
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
}
.diff-pane-left { border-right: 1px solid var(--border); }
.diff-pane-title {
  padding: 4px 10px; font-size: .72rem; font-weight: 600; color: var(--muted);
  background: var(--bg-soft); border-bottom: 1px solid var(--border);
  position: sticky; left: 0; z-index: 3;
}
.diff-rows-wrapper { min-width: max-content; }
.diff-row-pane {
  display: flex;
  align-items: stretch;
  min-height: 21px;
  line-height: 21px;
  width: 100%;
}
.diff-num {
  flex: 0 0 45px;
  padding: 0 8px; text-align: right; color: #6e7681;
  user-select: none; font-size: .72em;
  border-right: 1px solid rgba(255,255,255,0.08);
  position: sticky; left: 0; z-index: 2;
  background: var(--code-bg);
}
.diff-code { padding: 0 10px; white-space: pre; font-size: .78rem; z-index: 1; }
.diff-num.remove { background: color-mix(in srgb, #f85149 20%, var(--code-bg)); color: #f85149; }
.diff-code.remove { background: rgba(248, 81, 73, .15); display: inline-block; min-width: 100%; }
.diff-num.add { background: color-mix(in srgb, #3fb950 18%, var(--code-bg)); color: #3fb950; }
.diff-code.add { background: rgba(46, 160, 67, .15); display: inline-block; min-width: 100%; }
.diff-num.empty { background: color-mix(in srgb, #6e7681 10%, var(--code-bg)); }
.diff-code.empty { background: rgba(110, 118, 129, .04); }
.diff-pane::-webkit-scrollbar { height: 6px; }
.diff-pane::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.25); border-radius: 4px; }
@media (max-width: 768px) {
  .diff-split-container { grid-template-columns: 1fr; }
  .diff-pane-left { border-right: none; border-bottom: 2px solid var(--border); }
}
@media (max-width: 800px) {
  .diff-row {
    grid-template-columns: 38px minmax(0, 1fr) 22px 38px minmax(0, 1fr);
  }
}
@media (max-width: 560px) {
  .wrap { width: 95%; max-width: 95%; padding: 16px 12px 48px; }
  .meta-grid { grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); }
  body { font-size: 14px; }
}
`

const JS = `
(function () {
  function applyTheme(v) {
    document.documentElement.setAttribute("data-theme", v === "dark" ? "dark" : "light");
  }
  var forced = document.documentElement.getAttribute("data-theme-initial");
  if (forced === "light" || forced === "dark") applyTheme(forced);
  try {
    if (!forced) {
      var t = localStorage.getItem("export-html:theme");
      applyTheme(t || (window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
    }
  } catch (_) {}
  var btn = document.getElementById("theme-btn");
  if (btn) {
    btn.addEventListener("click", function () {
      var cur = document.documentElement.getAttribute("data-theme");
      var next = cur === "dark" ? "light" : "dark";
      applyTheme(next);
      try { localStorage.setItem("export-html:theme", next); } catch (_) {}
      document.documentElement.removeAttribute("data-theme-initial");
    });
  }
  function legacyCopy(btn, text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (_) {}
    document.body.removeChild(ta);
    if (ok) markCopied(btn);
  }
  function markCopied(btn) {
    if (!btn) return;
    btn.textContent = "Copied";
    btn.classList.add("copied");
    setTimeout(function () { btn.textContent = "Copy"; btn.classList.remove("copied"); }, 1500);
  }
  function wrapCodeBlocks() {
    var pres = document.querySelectorAll(".markdown pre");
    for (var i = 0; i < pres.length; i++) {
      var pre = pres[i];
      if (!pre || pre.closest(".codewrap") || pre.classList.contains("output")) continue;
      if (!pre.id) pre.id = "codeblock-auto-" + i;
      var wrap = document.createElement("div");
      wrap.className = "codewrap";
      var btn = document.createElement("button");
      btn.className = "copy-btn";
      btn.type = "button";
      btn.setAttribute("data-target", pre.id);
      btn.textContent = "Copy";
      pre.parentNode.insertBefore(wrap, pre);
      wrap.appendChild(btn);
      wrap.appendChild(pre);
    }
  }
  function syncDiffPanes() {
    var containers = document.querySelectorAll(".diff-split-container");
    for (var i = 0; i < containers.length; i++) {
      var panes = containers[i].querySelectorAll(".diff-pane");
      if (panes.length < 2) continue;
      var syncing = false;
      var sync = function (source) {
        if (syncing) return;
        syncing = true;
        var sl = source.scrollLeft;
        for (var j = 0; j < panes.length; j++) {
          if (panes[j] !== source) panes[j].scrollLeft = sl;
        }
        syncing = false;
      };
      for (var k = 0; k < panes.length; k++) {
        panes[k].addEventListener("scroll", (function (p) { return function () { sync(p); }; })(panes[k]), { passive: true });
      }
    }
  }
  try { wrapCodeBlocks(); } catch (_) {}
  try { syncDiffPanes(); } catch (_) {}
  document.addEventListener("click", function (e) {
    var btn = e.target && e.target.closest ? e.target.closest(".copy-btn") : null;
    if (!btn) return;
    var target = document.getElementById(btn.getAttribute("data-target"));
    if (!target) return;
    var text = target.innerText || target.textContent || "";
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { markCopied(btn); }, function () { legacyCopy(btn, text); });
    } else {
      legacyCopy(btn, text);
    }
  });
  var times = document.querySelectorAll("time[data-ts]");
  for (var i = 0; i < times.length; i++) {
    var el = times[i];
    var ts = parseInt(el.getAttribute("data-ts"), 10);
    if (!isNaN(ts)) {
      try { el.textContent = new Date(ts).toLocaleString(); } catch (_) {}
    }
  }
})();
`

function themeSvg(): string {
  return `
    <span class="sun"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm0-10a.75.75 0 0 1 .75.75v2a.75.75 0 0 1-1.5 0v-2A.75.75 0 0 1 8 1Zm5.3 1.7a.75.75 0 0 1 0 1.06l-1.4 1.4a.748.748 0 0 1-1.06-1.06l1.4-1.4a.75.75 0 0 1 1.06 0ZM11 8a.75.75 0 0 1 .75-.75h2a.75.75 0 0 1 0 1.5h-2A.75.75 0 0 1 11 8ZM1.7 9.06a.75.75 0 0 1 0-1.06l1.4-1.4a.748.748 0 0 1 1.06 1.06l-1.4 1.4a.75.75 0 0 1-1.06 0Zm7.3 1.94a.75.75 0 0 1 .75.75v2a.75.75 0 0 1-1.5 0v-2A.75.75 0 0 1 9 11Zm-5.06-.19a.75.75 0 0 1 1.06 1.06l-1.4 1.4a.75.75 0 0 1-1.06-1.06l1.4-1.4ZM11.06 9.06a.75.75 0 0 1 1.06-1.06l1.4 1.4a.748.748 0 0 1-1.06 1.06l-1.4-1.4Z"/></svg></span>
    <span class="moon"><svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.6 1.9A7 7 0 1 1 6.7 8.7 6.7 5.7 9.6 1.9Zm.8 1.5a5.5 5.5 0 1 0 6.2 6.2A5.5 5.5 0 0 1 10.4 3.4Z"/></svg></span>`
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
    <button class="theme-btn" id="theme-btn" type="button" title="Toggle dark / light">${themeSvg()}</button>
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
      leftRows += await renderPaneRow(row.old, "left")
      rightRows += await renderPaneRow(row.new, "right")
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
  let uniq = 0
  const blocks: string[] = []
  for (const m of conv.messages) {
    const isUser = m.role === "user"
    const head =
      `<div class="turn-head"><span class="turn-name">${isUser ? "You" : "Assistant"}</span>` +
      (m.modelID && !isUser ? ` <span>· <code>${escapeHtml(m.modelID)}</code></span>` : "") +
      ` <time data-ts="${m.created}">${escapeHtml(localTime(m.created))}</time>` +
      (m.finish ? ` <span>· ${escapeHtml(String(m.finish))}</span>` : "") +
      `</div>`
    const items: string[] = []
    for (const it of m.items) {
      if (it.kind === "text") {
        items.push(`<div class="markdown">${it.html}</div>`)
      } else if (it.kind === "reasoning") {
        items.push(`<details class="reasoning"><summary>Reasoning</summary><div class="markdown">${it.html}</div></details>`)
      } else if (it.kind === "tool") {
        const t = it
        const isFileDiff = (t.tool === "edit" || t.tool === "apply_patch") && t.diff !== undefined
        const isWrite = t.tool === "write" && t.content !== undefined
        if (isFileDiff || isWrite) {
          const file = t.filePath || t.title || "file"
          const diff = isWrite ? synthesizeWriteDiff(file, t.content as string) : (t.diff as string)
          const dur = t.start && t.end ? formatDur(t.end - t.start) : ""
          const statusLabel = t.status === "error" ? "error" : t.status === "completed" ? "completed" : t.status
          const statusClass = ["completed", "error", "running", "pending"].includes(t.status) ? t.status : "running"
          const counts =
            typeof t.additions === "number" || typeof t.deletions === "number"
              ? { additions: t.additions, deletions: t.deletions }
              : undefined
          const splitHtml = await renderSplitDiff(diff, file, counts)
          let extra = ""
          if (t.status === "error") {
            extra = `<details class="tool-error"><summary>Show error</summary><pre>${escapeHtml(t.error ?? t.output ?? "")}</pre></details>`
          } else if (t.output != null && t.output !== "") {
            const oh = await highlightPlainAsync(t.output)
            const id = `output-${uniq++}`
            extra = `<div class="tool-row"><div class="tool-lbl">Output</div><div class="codewrap"><button class="copy-btn" type="button" data-target="${id}">Copy</button><pre class="output" id="${id}">${oh}</pre></div></div>`
          }
          items.push(
            `<details class="toolcard"><summary><span class="tool-arrow">▸</span>` +
              `<span class="tool-name">${escapeHtml(t.tool)}</span><span class="tool-cmd">${escapeHtml(file)}</span>` +
              `<span class="tool-meta">${dur ? `${dur} · ` : ""}<span class="tool-status ${statusClass}">${escapeHtml(statusLabel)}</span></span></summary>` +
              `<div class="tool-body"><div class="edit-diff">` +
              `<div class="edit-diff-header"><span class="edit-icon">✎</span><span class="edit-tool">${escapeHtml(t.tool)}</span><span class="edit-file">${escapeHtml(file)}</span></div>` +
              `${splitHtml}` +
              `</div>${extra}</div></details>`,
          )
          continue
        }
        const dur = t.start && t.end ? formatDur(t.end - t.start) : ""
        const statusLabel = t.status === "error" ? "error" : t.status === "completed" ? "completed" : t.status
        const statusClass = ["completed", "error", "running", "pending"].includes(t.status) ? t.status : "running"
        const shellCmd = toolToShellCommand(t.tool, t.input)
        const inputLabel = shellCmd ? "Command" : "Input"
        const inputText = shellCmd ?? t.input
        const inputId = `toolinput-${uniq++}`
        let body = `<div class="tool-row"><div class="tool-lbl">${inputLabel}</div><div class="codewrap tool-input-wrap"><button class="copy-btn" type="button" data-target="${inputId}">Copy</button><pre class="tool-input" id="${inputId}">${await highlightPlainAsync(inputText)}</pre></div></div>`
        if (shellCmd) {
          body += `<div class="tool-row"><div class="tool-lbl">Input</div><div class="codewrap"><pre class="output">${await highlightPlainAsync(t.input)}</pre></div></div>`
        }
        const atts: string[] = []
        for (const f of t.attachments) atts.push(await renderFileItem(f, opts, cwd))
        for (const a of atts) body += `<div class="tool-row">${a}</div>`
        if (t.status === "error") {
          body += `<details class="tool-error"><summary>Show error</summary><pre>${escapeHtml(t.error ?? t.output ?? "")}</pre></details>`
        } else if (t.output != null && t.output !== "") {
          const html = await highlightPlainAsync(t.output)
          const id = `output-${uniq++}`
          body += `<div class="tool-row"><div class="tool-lbl">Output</div><div class="codewrap"><button class="copy-btn" type="button" data-target="${id}">Copy</button><pre class="output" id="${id}">${html}</pre></div></div>`
        }
        const cmdText = shellCmd ?? (t.title ? String(t.title) : t.input.split("\n")[0]?.slice(0, 120) ?? "")
        const cmd = `<span class="tool-cmd">${escapeHtml(cmdText)}</span>`
        items.push(
          `<details class="toolcard"><summary><span class="tool-arrow">▸</span><span class="tool-name">${escapeHtml(t.tool)}</span>${cmd}` +
            `<span class="tool-meta">${dur ? `${dur} · ` : ""}<span class="tool-status ${statusClass}">${escapeHtml(statusLabel)}</span></span></summary>` +
            `<div class="tool-body">${body}</div></details>`,
        )
      } else if (it.kind === "file") {
        items.push(await renderFileItem(it, opts, cwd))
      } else if (it.kind === "annotation") {
        items.push(`<div class="annotation">${escapeHtml(it.text)}</div>`)
      }
    }
    if (m.error) items.push(`<div class="errbar">error: ${escapeHtml(m.error)}</div>`)
    if (!items.length) continue
    blocks.push(`<div class="turn turn-${isUser ? "user" : "assistant"}">${head}${items.join("")}</div>`)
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
    `Generated ${localTime(Date.now())} by opencode export_html · ${conv.stats.messages} messages · ` +
    `${conv.stats.tools} tool calls · model ${escapeHtml(modelNote)}`
  const initialTheme = opts.theme === "light" || opts.theme === "dark" ? opts.theme : ""
  return `<!doctype html>
<html lang="en"${initialTheme ? ` data-theme-initial="${initialTheme}"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="opencode-export-html">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
<header class="chat-header">${renderMeta(conv, opts)}</header>
<main class="chat">${body}</main>
<footer class="chat-footer">${footer}</footer>
</div>
<script>${JS}</script>
</body>
</html>
`
}

/* ------------------------------ 7. tool ---------------------------------- */

function resolveOutput(opts: ExportOptions, cwd: string, meta: SessionMeta): string {
  if (opts.output) return path.resolve(cwd, opts.output)
  const dir = path.join(cwd || process.cwd(), "exports")
  const base = slugify(meta.title) || `session-${meta.id.slice(-8)}`
  return path.join(dir, `${base}-${stamp()}.html`)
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
): Promise<{ file: string; htmlSize: number; conversation: Conversation }> {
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
  const conversation = await loadConversation(sessionForMeta, normalizeV2Messages(rawMessages), opts, signal)
  check()
  const html = await renderDocument(conversation, opts, cwd)
  check()
  const file = resolveOutput(opts, cwd, conversation.meta)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, html, "utf-8")
  return { file, htmlSize: Buffer.byteLength(html), conversation }
}

const EXPORT_STATUS_FILE = ".export-session.json"

type ExportStatus =
  | { status: "running"; started: number }
  | { status: "done"; started: number; file: string; messages?: number; tools?: number }
  | { status: "error"; started: number; message: string }

async function writeExportStatus(cwd: string, status: ExportStatus): Promise<void> {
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
        name: "export_html",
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
          }
          const { file, htmlSize, conversation } = await exportCurrentSessionV2(ctx, context.sessionID, opts, context.signal)
          const s = conversation.stats
          const rel = file.startsWith(directory) ? file.slice(directory.length) : file
          const text =
            `Exported conversation "${conversation.meta.title}" to:\n${file}\n\n` +
            `${s.messages} messages · ${s.tools} tool calls · ${s.errors} errors · ${(htmlSize / 1024).toFixed(1)} KiB` +
            (s.reasoning ? ` · ${s.reasoning} reasoning block(s)` : "") +
            (s.redactions > 0 ? ` · ${s.redactions} value(s) redacted` : "") +
            `\n\nOpen it with \`open "${rel}"\``
          return {
            content: text,
            metadata: { file, size: htmlSize, messages: s.messages, tools: s.tools, errors: s.errors, redactions: s.redactions },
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
            const { file, conversation } = await exportCurrentSessionV2(ctx, sessionID, opts)
            await writeExportStatus(cwd, {
              status: "done",
              started,
              file,
              messages: conversation.stats.messages,
              tools: conversation.stats.tools,
            })
            if (opts.open !== false) openReport(file)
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