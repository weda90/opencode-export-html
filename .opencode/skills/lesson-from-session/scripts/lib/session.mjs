// Parses a session export into ordered turns and tool calls.
//
// Adapters, auto-detected:
//   dsh-html      DSH `opencode-export-html` export
//   opencode-json opencode `/export` JSON ({messages:[...]}) or an array
//   export-json   this repo's export: {messages:[{items:[{kind:"tool",...}]}]}
//   export-md     this repo's MD export: `## N · role · HH:MM` + `**Tool \`x\`**`
//   markdown      generic Markdown export with `## User` / `## Assistant` + fences
//
// Every adapter returns the same shape, so digest and verify never care which
// format they were given:
//
//   turn = { role, prose, tools: [tool] }
//   tool = { name, summary, status, rows: [row], input: [row], output: [row] }
//   row  = { label, kind: 'tool-input' | 'output', body }
//
// Adding a format means writing one parser and one line in detect().

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export const text = (html) => decode(html.replace(/<[^>]+>/g, ''));
export const norm = (s) => s.replace(/[ \t]+/g, ' ').trim();

// Tool names differ per harness. Lowercased before use.
// `execute`/`console` are deliberately absent: in some harnesses they are a
// JavaScript runner, and counting one as a shell command would let a bash fence
// verify against code that never ran in a shell. Pass --shell-tools to add them.
export const SHELL_TOOLS = ['shell', 'bash', 'sh', 'zsh', 'terminal', 'pwsh', 'powershell', 'cmd', 'execute_command', 'run_terminal_cmd', 'run_command', 'shell_command'];
export const EDIT_TOOLS = ['write', 'edit', 'patch', 'multiedit', 'writemulti', 'apply_patch', 'create', 'str_replace_editor'];

const lower = (s) => String(s ?? '').trim().toLowerCase();
const asBody = (v) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2));

// One command string from a tool's input, whatever shape the adapter stored.
// JSON input is common ({command}, {cmd}, {script}), so unwrap it.
export function commandOf(tool) {
  const input = tool.input.map((r) => r.body).join('\n');
  const trimmed = input.trim();
  if (trimmed.startsWith('{')) {
    try {
      const j = JSON.parse(trimmed);
      const cmd = j.command ?? j.cmd ?? j.script ?? j.input;
      if (typeof cmd === 'string') return cmd;
    } catch {
      // not JSON after all: the input is literal text
    }
  }
  return input;
}

// --------------------------------------------------------------- dsh-html

const ROW = /<div class="tool-row"><div class="tool-lbl">([\s\S]*?)<\/div>[\s\S]*?<pre class="(tool-input|output)"[^>]*>([\s\S]*?)<\/pre>/g;

function rows(card) {
  const out = [];
  for (const m of card.matchAll(ROW)) {
    out.push({ label: norm(text(m[1])), kind: m[2], body: text(m[3]) });
  }
  return out;
}

function toolCall(card) {
  const name = card.match(/class="tool-name">([\s\S]*?)<\/span>/);
  const cmd = card.match(/class="tool-cmd">([\s\S]*?)<\/span>/);
  const status = card.match(/class="tool-status[^"]*">([\s\S]*?)<\/span>/);
  const body = rows(card);
  return {
    name: name ? lower(norm(text(name[1]))) : '?',
    summary: cmd ? norm(text(cmd[1])) : '',
    status: status ? norm(text(status[1])) : '',
    rows: body,
    // shell calls repeat the command in a "Command" row; drop that duplicate
    input: body.filter((r) => r.kind === 'tool-input'),
    output: body.filter((r) => r.kind === 'output'),
  };
}

export function parseDshHtml(html) {
  const turns = [];
  const marks = [...html.matchAll(/<div class="turn turn-(user|assistant)"[^>]*>/g)];
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].index;
    const end = i + 1 < marks.length ? marks[i + 1].index : html.length;
    const chunk = html.slice(start, end);
    const prose = [chunk.match(/<div class="markdown">([\s\S]*?)<\/div>\s*(?:<div class="tool-|<details class="toolcard"|<\/div>)/)];
    turns.push({
      role: marks[i][1],
      prose: prose[0] ? text(prose[0][1]).trim() : '',
      tools: chunk.split('<details class="toolcard"').slice(1).map(toolCall),
    });
  }
  return turns;
}

// ------------------------------------------------------------------- json

function toolFromRaw(x) {
  if (!x || typeof x !== 'object') return null;
  const name = x.name ?? x.tool ?? x.toolName ?? x.info?.name;
  if (!name) return null;
  const input = x.input ?? x.args ?? x.arguments ?? x.state?.input;
  const output = x.output ?? x.result ?? x.state?.output;
  const status = x.status ?? x.state?.status ?? '';
  const rows = [];
  if (input !== undefined) rows.push({ label: 'input', kind: 'tool-input', body: asBody(input) });
  if (output !== undefined) rows.push({ label: 'output', kind: 'output', body: asBody(output) });
  return {
    name: lower(name),
    summary: typeof input === 'string' ? input : (input?.path ?? input?.filePath ?? ''),
    status: String(status ?? ''),
    rows,
    input: rows.filter((r) => r.kind === 'tool-input'),
    output: rows.filter((r) => r.kind === 'output'),
  };
}

export function parseJson(raw) {
  const data = JSON.parse(raw);
  const items = Array.isArray(data)
    ? data
    : (data.messages ?? data.turns ?? data.items ?? data.session?.messages ?? []);
  if (!Array.isArray(items)) throw new Error('JSON export has no array of messages');

  return items.map((item) => {
    const role = lower(item.role ?? item.info?.role ?? item.from ?? 'assistant');
    const tools = [];
    let prose = item.content ?? item.info?.content ?? item.text ?? '';
    if (Array.isArray(prose)) prose = prose.map((p) => (typeof p === 'string' ? p : (p?.text ?? ''))).join('\n');

    const parts = Array.isArray(item.parts) ? item.parts : [];
    if (parts.length) {
      prose = parts.filter((p) => p.type === 'text' || p.type === 'reasoning').map((p) => p.text ?? '').join('\n');
      for (const p of parts) if (p.type === 'tool') { const t = toolFromRaw(p); if (t) tools.push(t); }
    }
    for (const key of ['tools', 'tool_calls', 'toolCalls']) {
      if (Array.isArray(item[key])) for (const x of item[key]) { const t = toolFromRaw(x); if (t) tools.push(t); }
    }
    // this repo's export JSON: items[].kind === "tool"
    if (!tools.length && Array.isArray(item.items)) {
      for (const it of item.items) if (it.kind === 'tool') { const t = toolFromExportItem(it); if (t) tools.push(t); }
    }
    return { role, prose: String(prose ?? '').trim(), tools };
  });
}

// --------------------------------------------------------------- markdown
//
// A Markdown export carries no tool metadata, only fences. Convention:
// a bash/sh/shell/zsh fence is a command; a fence introduced by "Output",
// "Result" or "stdout", or any other language, is output for the last command.
// Misreading a command as output makes verify fail loudly, never pass.

export function parseMarkdown(md) {
  const turns = [];
  let turn = null;
  let fence = null;
  let lastText = '';
  let current = null;

  const startTurn = (role) => {
    turn = { role, prose: [], tools: [] };
    turns.push(turn);
    current = null;
  };
  const ensureTurn = () => {
    if (!turn) startTurn('assistant');
    return turn;
  };
  const pushOutput = (bodyText) => {
    const row = { label: 'output', kind: 'output', body: bodyText };
    if (current) {
      current.output.push(row);
      current.rows.push(row);
      return;
    }
    const synthetic = { name: 'output', summary: '', status: '', rows: [row], input: [], output: [row] };
    ensureTurn().tools.push(synthetic);
    current = synthetic;
  };
  const flush = () => {
    const bodyText = fence.body.join('\n').replace(/^\n+|\n+$/g, '');
    const shellish = /^(bash|sh|shell|zsh|sh-session)$/.test(fence.lang);
    const saysOutput = /output|result|stdout/i.test(fence.above);
    if (!bodyText.trim()) return;
    if (shellish && !saysOutput) {
      const row = { label: 'input', kind: 'tool-input', body: bodyText };
      const tool = { name: 'shell', summary: bodyText.split('\n')[0].slice(0, 120), status: '', rows: [row], input: [row], output: [] };
      ensureTurn().tools.push(tool);
      current = tool;
    } else {
      pushOutput(bodyText);
    }
  };

  for (const line of md.split('\n')) {
    const roleLine = line.match(/^#{1,3}\s+(you|user|assistant|system|tool|human|ai)\b(.*)$/i);
    if (!fence && roleLine) {
      startTurn(lower(roleLine[1]));
      lastText = '';
      continue;
    }
    const f = line.match(/^(`{3,})([a-z-]*)\s*$/i);
    if (f && !fence) {
      fence = { tick: f[1].length, lang: lower(f[2]), above: lastText, body: [] };
      continue;
    }
    if (f && fence && f[1].length === fence.tick && !f[2]) {
      flush();
      fence = null;
      continue;
    }
    if (fence) {
      fence.body.push(line);
      continue;
    }
    // text before the first role heading is a document title, not a turn
    if (turn) turn.prose.push(line);
    if (line.trim()) lastText = line.trim();
  }
  if (fence) { flush(); }

  return turns.map((t) => ({ ...t, prose: t.prose.join('\n').trim() }))
    .filter((t) => t.prose || t.tools.length);
}

// --------------------------------------------------------------- export-html json
// This repo's own export JSON: { messages: [ { role, items: [
//   { kind: "tool", tool, input, output, diff, filePath, status, title } ] } ] }
// `input`/`output`/`diff` are raw strings (often JSON text or file content).

function toolFromExportItem(x) {
  if (!x || typeof x !== 'object') return null;
  const name = x.tool ?? x.name ?? x.toolName ?? x.info?.name;
  if (!name) return null;
  const input = x.input ?? x.command ?? x.rawInput ?? '';
  const output = x.output ?? x.result ?? x.rawOutput ?? '';
  const status = x.status ?? x.state?.status ?? '';
  const rows = [];
  if (input !== undefined && input !== '') rows.push({ label: 'input', kind: 'tool-input', body: asBody(input) });
  if (output !== undefined && output !== '') rows.push({ label: 'output', kind: 'output', body: asBody(output) });
  return {
    name: lower(name),
    summary: typeof input === 'string' ? input : (x.filePath ?? x.path ?? ''),
    status: String(status ?? ''),
    // keep structural fields the renderer needs for before/after views
    filePath: x.filePath ?? x.path ?? x.file ?? '',
    diff: x.diff ?? '',
    additions: x.additions ?? null,
    deletions: x.deletions ?? null,
    title: x.title ?? '',
    rows,
    input: rows.filter((r) => r.kind === 'tool-input'),
    output: rows.filter((r) => r.kind === 'output'),
  };
}

export function parseExportJson(raw) {
  const data = JSON.parse(raw);
  const items = Array.isArray(data)
    ? data
    : (data.messages ?? data.turns ?? data.items ?? []);
  if (!Array.isArray(items)) throw new Error('JSON export has no array of messages');

  return items.map((item) => {
    const role = lower(item.role ?? item.info?.role ?? item.from ?? 'assistant');
    const prose = Array.isArray(item.items)
      ? item.items.filter((it) => it.kind === 'text' || it.kind === 'reasoning').map((it) => it.rawText ?? it.text ?? '').join('\n')
      : (item.content ?? item.text ?? '');
    const tools = [];
    for (const it of (item.items ?? [])) {
      if (it.kind === 'tool') { const t = toolFromExportItem(it); if (t) tools.push(t); }
    }
    return { role, prose: String(prose ?? '').trim(), tools };
  });
}

// --------------------------------------------------------------- export-html md
// This repo's own Markdown export:
//   ## N · role · HH:MM        turn header
//   **Tool `name`** — status   tool call header
//   ```bash                    input command (only shell commands carry the real text)
//   $ find . -name ...
//   ```
//   ```diff / ```text          output
export function parseExportMd(md) {
  const turnRe = /^#{1,3}\s+(\d+)\s*·\s*(user|assistant|human|ai|system|tool)\s*·/;
  const toolRe = /^\*\*Tool\s+`([^`]+)`\*\*\s*—\s*(.*)$/;
  const turns = [];
  let currentTurn = null;
  let currentTool = null;
  let fence = null;

  const flushFence = () => {
    if (!fence || !currentTool) { fence = null; return; }
    const bodyText = fence.body.join('\n').replace(/^\n+|\n+$/g, '');
    if (!bodyText.trim()) { fence = null; return; }
    const shellish = /^(bash|sh|shell|zsh|sh-session)$/.test(fence.lang);
    const row = { label: shellish ? 'input' : 'output', kind: shellish ? 'tool-input' : 'output', body: bodyText };
    if (shellish) {
      // strip a leading "$ " prompt from shell commands
      const cleaned = bodyText.replace(/^\$\s+/m, '').replace(/^\$\s+/gm, '');
      row.body = cleaned;
      currentTool.input.push(row);
    } else {
      currentTool.output.push(row);
    }
    currentTool.rows.push(row);
    fence = null;
  };

  for (const line of md.split('\n')) {
    const mTurn = line.match(turnRe);
    if (mTurn && !fence) {
      flushFence();
      currentTurn = { role: lower(mTurn[2]), prose: [], tools: [] };
      currentTool = null;
      turns.push(currentTurn);
      continue;
    }
    if (!currentTurn) continue;

    const mTool = line.match(toolRe);
    if (mTool && !fence) {
      flushFence();
      currentTool = { name: lower(mTool[1]), status: mTool[2].trim(), rows: [], input: [], output: [], summary: '' };
      currentTurn.tools.push(currentTool);
      continue;
    }

    const f = line.match(/^(`{3,})([a-z-]*)\s*$/);
    if (f && !fence) {
      fence = { tick: f[1].length, lang: lower(f[2]), body: [] };
      continue;
    }
    if (f && fence && f[1].length === fence.tick && !f[2]) {
      flushFence();
      continue;
    }
    if (fence) {
      fence.body.push(line);
      continue;
    }

    if (line.trim()) currentTurn.prose.push(line);
  }
  flushFence();

  return turns.filter((t) => t.prose.length || t.tools.length);
}

// -------------------------------------------------------------- dispatch

export function detectFormat(input, filePath = '') {
  if (/\.json$/i.test(filePath)) return 'json';
  const head = input.trimStart().slice(0, 1);
  if (head === '{' || head === '[') {
    try { JSON.parse(input); return 'json'; } catch { /* not JSON, keep looking */ }
  }
  // dsh-html needs real turn containers in the opening KB — a quoted
  // "<details class=\"toolcard\">" inside a markdown transcript must not
  // masquerade as dsh-html.
  const headKB = input.slice(0, 2048);
  if (headKB.includes('<article class="turn"') || headKB.includes('<div class="turn turn-')) return 'dsh-html';
  if (/^#{1,3}\s+\d+\s*·\s*(user|assistant|human|ai|system|tool)\s*·/m.test(input)) return 'export-md';
  if (/^#{1,3}\s+(user|you|assistant|human|system|tool)\b/im.test(input)) return 'markdown';
  return 'unknown';
}

export function parseSession(input, filePath = '') {
  const format = detectFormat(input, filePath);
  const turns = format === 'dsh-html' ? parseDshHtml(input)
    : format === 'json' ? parseJson(input)
      : format === 'export-json' ? parseExportJson(input)
        : format === 'export-md' ? parseExportMd(input)
          : format === 'markdown' ? parseMarkdown(input)
            : [];
  return { format, turns };
}

export function collect(turns) {
  const commands = [];
  const outputs = [];
  turns.forEach((turn, t) => turn.tools.forEach((tool, k) => {
    const id = `T${t + 1}.${k + 1}`;
    if (tool.input.length) commands.push({ id, cmd: norm(commandOf(tool)), tool: tool.name });
    tool.output.forEach((r) => outputs.push({ id, body: r.body }));
  }));
  return { commands, outputs };
}
