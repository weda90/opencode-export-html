import { exportCurrentSessionV2, writeExportStatus } from "./plugins/export-html.ts"
import * as path from "node:path"
import { writeFile, mkdir } from "node:fs/promises"

const outDir = path.join(process.cwd(), "demo-output")
await mkdir(outDir, { recursive: true })

const session = {
  id: "ses_demo",
  title: "Demo Session",
  model: "anthropic/claude-sonnet-4-6",
  agent: "build",
  directory: outDir,
  time: { created: Date.now(), updated: Date.now() },
  tokens: { input: 150, output: 300, reasoning: 80 },
  cost: 0.02,
}

const messages = [
  {
    info: { role: "user", model: "anthropic/claude-sonnet-4-6" },
    parts: [{ type: "text", text: "Help me plan a new React dashboard" }],
  },
  {
    info: { role: "assistant", model: "anthropic/claude-sonnet-4-6" },
    parts: [
      { type: "reasoning", text: "The user wants a React dashboard. I should suggest a stack and folder structure." },
      { type: "tool", tool: "write", state: { status: "completed", input: { path: "dashboard.tsx", content: "export function Dashboard() { return <div>Hello</div> }" }, output: "Written 5 lines" } },
    ],
  },
]

const ctx: any = {
  session: {
    get: async () => session,
    context: async () => messages,
  },
  location: { directory: outDir },
  tool: { transform: () => {} },
  command: { transform: () => {} },
}

const opts = { format: "json,md,html", redact: false, includeReasoning: true }
const { files, conversation } = await exportCurrentSessionV2(ctx, session.id, opts)

await writeExportStatus(outDir, {
  status: "done",
  started: Date.now(),
  file: files[0],
  files,
  messages: conversation.stats.messages,
  tools: conversation.stats.tools,
})

console.log("✅ Demo output written to:", outDir)
console.log("   Run: ls demo-output/")
console.log("   Then: cat demo-output/*.json")
