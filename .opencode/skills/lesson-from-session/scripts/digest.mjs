#!/usr/bin/env node
// Turns a multi-megabyte session export into a small, ordered digest a human
// (or an agent) can actually read: what was asked, what was said, what ran,
// what came back. Anchors (T12.3) are stable and follow document order.
//
// Works on export-html, json and markdown exports; the format is detected and
// printed so a wrong guess is visible instead of silently empty.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseSession, commandOf, norm, SHELL_TOOLS, EDIT_TOOLS } from './lib/session.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const file = args[0];
if (!file) {
  console.error('usage: node digest.mjs <session.{html,json,md}> [--manual] [--json <file>] [--tools shell,write] [--max-lines 20] [--prose 3] [--grep pat] [--from T100] [--to T140] [--out file] [--index]');
  process.exit(2);
}

const shellSet = new Set(SHELL_TOOLS);
const editSet = new Set(EDIT_TOOLS);
const detailTools = new Set([...SHELL_TOOLS, ...EDIT_TOOLS]);
const toolsFlag = flag('tools', null);
const manual = args.includes('--manual');
let tools = manual
  ? null
  : (toolsFlag ?? SHELL_TOOLS.join(',')).split(',').filter(Boolean);
const maxLines = Number(flag('max-lines', 20));
const proseLines = Number(flag('prose', 3));
const grep = flag('grep', null);
const from = flag('turn', null) ?? flag('from', null);
const to = flag('turn', null) ?? flag('to', null);
const outFile = flag('out', null);
const jsonOut = flag('json', null);
const index = args.includes('--index');

let parsed;
try {
  parsed = parseSession(readFileSync(file, 'utf8'), file);
} catch (err) {
  console.error(`cannot read ${file}: ${err.message}`);
  process.exit(2);
}
const { format, turns } = parsed;
const all = turns.flatMap((turn) => turn.tools);
const counts = {};
for (const tool of all) counts[tool.name] = (counts[tool.name] ?? 0) + 1;

// `--turn T539` with no --tools means "show me that turn", not "show me its shell calls"
const turnOnly = flag('turn', null);
if (turnOnly && !toolsFlag) tools = Object.keys(counts);

const turnNum = (id) => Number(String(id).replace(/^T/, '').split('.')[0]);
const inRange = (id) => {
  const n = turnNum(id);
  return (!from || n >= turnNum(from)) && (!to || n <= turnNum(to));
};
const isShell = (tool) => shellSet.has(tool.name);
const targetOf = (tool) => {
  const input = tool.input.map((r) => r.body).join('\n');
  const json = input.trim().startsWith('{') ? (() => { try { return JSON.parse(input); } catch { return null; } })() : null;
  return json?.path ?? json?.filePath ?? json?.file ?? (tool.summary && tool.summary !== '{' ? tool.summary : '');
};
const clip = (body, limit) => {
  const lines = body.replace(/\t/g, '  ').split('\n').map((l) => l.replace(/\s+$/, ''));
  const shown = lines.slice(0, limit);
  const pad = ' '.repeat(4);
  const tail = lines.length > limit ? `\n${pad}… +${lines.length - limit} lines` : '';
  return shown.join('\n').split('\n').map((l) => pad + l).join('\n') + tail;
};

const lines = [
  `# ${file.split('/').pop()}`,
  '',
  `${format} · ${turns.length} turns · ${all.length} tool calls · ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' · ')}`,
  `showing: ${manual ? 'ALL tool calls (manual replay)' : (!toolsFlag && !turnOnly ? 'shell tools' : (tools.join(',') || 'none'))}${grep ? ` matching /${grep}/` : ''} · output capped at ${maxLines} lines`,
  '',
];

turns.forEach((turn, t) => {
  const id = `T${t + 1}`;
  if (!inRange(id)) return;
  const kept = turn.tools
    .map((tool, k) => ({ tool, id: `${id}.${k + 1}` }))
    .filter(({ tool }) => !tools || tools.includes(tool.name))
    .filter(({ tool }) => !grep || grep.split('|').some((p) => (tool.summary + tool.input.map((r) => r.body).join('')).includes(p)));
  const prose = proseLines > 0 ? turn.prose.split('\n').filter((l) => l.trim()) : [];
  if (!kept.length && !prose.length) return;
  if (index) {
    for (const { tool, id: tid } of kept) {
      const input = norm(tool.input.map((r) => r.body).join(' ').replace(/\n/g, ' '));
      const what = isShell(tool)
        ? norm(commandOf(tool)).replace(/^cd \S+ && /, '').slice(0, 150)
        : (targetOf(tool) || input).slice(0, 120);
      const tier = detailTools.has(tool.name) ? 'DETAIL' : 'summary';
       lines.push(`${tid.padEnd(8)} ${tool.name.padEnd(9)} ${tier.padEnd(8)} ${what}`);
    }
    return;
  }
  lines.push(`## ${id} ${turn.role}`);
  for (const entry of prose.slice(0, proseLines + 1)) lines.push(entry.trim());
  if (prose.length > proseLines) lines.push('…');
  lines.push('');
  for (const { tool, id: tid } of kept) {
    const target = isShell(tool) ? '' : (targetOf(tool) ? `  ${targetOf(tool).slice(0, 100)}` : '');
    lines.push(`### ${tid} ${tool.name}${tool.status ? ` · ${tool.status}` : ''}${target}`);
    const input = tool.input.map((r) => r.body).join('\n');
    if (isShell(tool)) {
      const cmd = norm(commandOf(tool).replace(/\n/g, ' '));
      lines.push(`cmd ${cmd.slice(0, 300)}${cmd.length > 300 ? ' …' : ''}`);
    } else if (input) {
      lines.push(clip(input, Math.min(maxLines, 8)));
    }
    for (const r of tool.output) {
      lines.push(`out (${r.label.toLowerCase()})`);
      lines.push(clip(r.body, maxLines));
    }
    lines.push('');
  }
});

const result = lines.join('\n');

// normalized model for render / verify: one stable shape whatever the source
if (jsonOut) {
  const keptTurns = turns.filter((_, t) => inRange(`T${t + 1}`));
  const model = {
    format,
    source: file,
    range: { from: from || null, to: to || null },
    turns: keptTurns.map((turn) => ({
      role: turn.role,
      prose: turn.prose,
      tools: turn.tools.map((tool) => ({
        name: tool.name,
        summary: tool.summary,
        status: tool.status,
        tier: detailTools.has(tool.name) ? 'DETAIL' : 'summary',
        filePath: tool.filePath || '',
        diff: tool.diff || '',
        additions: tool.additions ?? null,
        deletions: tool.deletions ?? null,
        title: tool.title || '',
        input: tool.input.map((r) => r.body),
        output: tool.output.map((r) => r.body),
        content: tool.content || '',
      })),
    })),
  };
  writeFileSync(jsonOut, JSON.stringify(model, null, 2));
  console.log(`${file.split('/').pop()} → ${jsonOut}  ${keptTurns.length} turn(s) · ${model.turns.reduce((n, t) => n + t.tools.length)} tool call(s)  ${Buffer.byteLength(JSON.stringify(model))}B`);
}

if (turnOnly && lines.length <= 5) {
  console.error(`note: ${turnOnly} produced nothing — no such turn, or its tools were all filtered out by --tools ${tools.join(',')}`);
}
if (outFile) {
  writeFileSync(outFile, result);
  console.log(`${file.split('/').pop()} → ${outFile}  ${result.split('\n').length} lines  ${Buffer.byteLength(result)}B`);
} else if (!jsonOut) {
  process.stdout.write(result);
}
