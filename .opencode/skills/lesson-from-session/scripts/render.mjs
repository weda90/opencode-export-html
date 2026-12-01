#!/usr/bin/env node
// Renders the normalized digest model into a learner-driven manual.
// One step per successful tool call (create/edit/delete/shell/tool-call),
// quoted verbatim from the session so a reader can reproduce it manually.
// Failed / cancelled / pending calls are excluded (counted in the header).
// Read-only git history commands are excluded (git log/show/diff/status/…).
//
//   node scripts/render.mjs <model.json> <out.md> [title]

import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const [modelPath, outPath, titleArg] = args;
if (!modelPath || !outPath) {
  console.error('usage: node scripts/render.mjs <model.json> <out.md> [title]');
  process.exit(2);
}

let model;
try {
  model = JSON.parse(readFileSync(modelPath, 'utf8'));
} catch (err) {
  console.error('cannot read ' + modelPath + ': ' + err.message);
  process.exit(2);
}

const includeGit = args.includes('--include-git');

const base = outPath.split('/').pop().replace(/\.md$/, '');
const title = titleArg || base;
const sessionRef = model.source || '<session export>';

const BT = '`';
const fence = (lang, body, ticks) => {
  const t = ticks || 3;
  const open = BT.repeat(t) + lang + '\n';
  const close = BT.repeat(t) + '\n';
  return open + body + '\n' + close;
};
const hasFences = (body) => /^`{3,}/m.test(body);
const ticksFor = (body) => hasFences(body) ? 5 : 3;

const OK = new Set(['', 'completed', 'success', 'ok', 'done']);
const isOk = (s) => OK.has(String(s || '').trim().toLowerCase());

const READONLY_GIT = /^\s*git\s+(log|show|diff|status|branch|blame|reflog|remote|config|ls-files|rev-parse|describe)\b/i;
const isReadonlyGit = (cmd) => cmd.split(/\n/).some((l) => READONLY_GIT.test(l.trim()));

const isShell = (t) => /^(shell|bash|sh|zsh|terminal|pwsh|powershell|cmd|execute_command|run_terminal_cmd|run_command|shell_command)$/i.test(t.name);
const isEdit = (t) => /^(edit|patch|multiedit|writemulti|apply_patch|str_replace_editor)$/i.test(t.name);
const isWrite = (t) => /^(write|create)$/i.test(t.name);
const isDelete = (t) => /^(delete|remove|rm|unlink)$/i.test(t.name);

function parseJsonInput(s) {
  const t = (s || '').trim();
  if (!t.startsWith('{')) return null;
  try { return JSON.parse(t); } catch { return null; }
}

function pathOf(tool) {
  if (tool.filePath) return tool.filePath;
  const j = parseJsonInput(tool.input.join('\n'));
  return j?.path ?? j?.filePath ?? j?.file ?? tool.summary ?? '';
}

const blocks = [];
let stepNo = 0;
const summaryLines = [];
const excluded = { failed: 0, pending: 0, git: 0 };

for (const turn of model.turns) {
  // Prose is narration attached to a step — only emit it if this turn
  // actually produces a step, otherwise trailing wrap-up/meta prose is
  // orphaned at the end of the manual (leaked session chatter).
  let pendingProse = null;
  if (turn.prose) {
    const p = turn.prose.trim();
    if (p) pendingProse = '_' + p.replace(/\n/g, ' ') + '_';
  }
  for (const tool of turn.tools) {
    if (!isOk(tool.status)) {
      if (/pending|running/i.test(tool.status)) excluded.pending++;
      else excluded.failed++;
      continue;
    }
    if (tool.tier === 'summary' && !isShell(tool) && !isEdit(tool) && !isWrite(tool) && !isDelete(tool)) {
      summaryLines.push('- `' + tool.name + '` ' + (tool.summary || '').slice(0, 100));
      continue;
    }
    if (isShell(tool)) {
      const cmd = tool.input.join('\n').trim();
      if (!includeGit && isReadonlyGit(cmd)) { excluded.git++; continue; }
    }

    stepNo++;
    if (pendingProse) {
      blocks.push(pendingProse);
      pendingProse = null;
    }
    const parts = [];
    const path = pathOf(tool);

    if (isShell(tool)) {
      const cmd = tool.input.join('\n').trim();
      parts.push('\n' + fence('bash', cmd));
      if (tool.output.length) {
        const out = tool.output.join('\n');
        parts.push('\n' + fence('text', out, ticksFor(out)));
      }
      blocks.push('## Step ' + stepNo + ': Run command' + parts.join(''));
    } else if (isWrite(tool)) {
      // Prefer tool.content (extracted by the parser) over parsing input
      const content = tool.content && tool.content.trim() ? tool.content
        : (() => {
            const j = parseJsonInput(tool.input.join('\n'));
            return (j && typeof j.content === 'string') ? j.content : tool.input.join('\n');
          })();
      if (path) parts.push('\nFile: ' + BT + path + BT);
      parts.push('\n' + fence('', content, ticksFor(content)));
      blocks.push('## Step ' + stepNo + ': Create ' + BT + (path || 'file') + BT + parts.join(''));
    } else if (isEdit(tool)) {
      const adds = tool.additions, dels = tool.deletions;
      const suffix = (adds != null || dels != null) ? ' (' + (adds != null ? '+' + adds : '') + (dels != null ? ' −' + dels : '') + ')' : '';
      if (path) parts.push('\nFile: ' + BT + path + BT + suffix);
      if (tool.diff) {
        parts.push('\n' + fence('diff', tool.diff, ticksFor(tool.diff)));
      } else {
        const j = parseJsonInput(tool.input.join('\n'));
        if (j && (j.oldString != null || j.newString != null)) {
          if (j.oldString != null) parts.push('\nBefore:\n' + fence('diff', j.oldString, ticksFor(j.oldString)));
          if (j.newString != null) parts.push('\nAfter:\n' + fence('diff', j.newString, ticksFor(j.newString)));
        } else if (tool.output.length) {
          const d = tool.output.join('\n');
          parts.push('\n' + fence('diff', d, ticksFor(d)));
        } else {
          parts.push('\n_(no diff available in the export)_');
        }
      }
      blocks.push('## Step ' + stepNo + ': Edit ' + BT + (path || 'file') + BT + parts.join(''));
    } else if (isDelete(tool)) {
      if (path) parts.push('\nDelete: ' + BT + path + BT);
      if (tool.output.length) {
        const out = tool.output.join('\n');
        parts.push('\n' + fence('text', out, ticksFor(out)));
      }
      blocks.push('## Step ' + stepNo + ': Delete ' + BT + (path || 'file') + BT + parts.join(''));
    } else {
      // other detail tool calls (browser, MCP, etc.)
      if (tool.input.length) {
        const inBody = tool.input.join('\n');
        parts.push('\n' + fence('text', inBody, ticksFor(inBody)));
      }
      if (tool.output.length) {
        const outBody = tool.output.join('\n');
        parts.push('\n' + fence('text', outBody, ticksFor(outBody)));
      }
      blocks.push('## Step ' + stepNo + ': ' + tool.name + parts.join(''));
    }
  }
}

const excludedLine = (excluded.failed + excluded.pending + excluded.git)
  ? 'Steps excluded: ' + excluded.failed + ' failed · ' + excluded.pending + ' pending · ' + excluded.git + ' read-only git (use --include-git to keep them).'
  : '';

const rangeLine = model.range && (model.range.from || model.range.to)
  ? 'range: ' + (model.range.from || 'start') + '-' + (model.range.to || 'end')
  : null;
const md = [
  '---',
  'title: ' + JSON.stringify(title),
  'session: ' + sessionRef,
  ...(rangeLine ? [rangeLine] : []),
  '---',
  '',
  '# ' + title,
  '',
  'A learner-driven manual: every successful file create/edit/delete, shell command, and tool call from the session is one step, in order, with its full input and output. Nothing is invented, nothing needs a git log or the original session.',
  '',
  'Total tool calls in session: ' + model.turns.reduce((n, t) => n + t.tools.length, 0) + '. Steps in this manual: ' + stepNo + '. ' + excludedLine,
  '',
  '## How to use this manual',
  '',
  '- Read top to bottom. Each `## Step N` is one thing the agent did.',
  '- Type the command yourself (or recreate the file) before looking at the expected output.',
  '- A `diff` block shows only what changed; an empty `Before`/`After` means the export did not carry it.',
  '',
  '## Quick reference (read-only calls, one line each)',
  '',
  summaryLines.length ? summaryLines.join('\n') : '_none_',
  '',
  '## Steps',
  '',
  blocks.join('\n'),
  '',
].join('\n');

writeFileSync(outPath, md);
console.log('wrote ' + outPath + '  ' + md.split('\n').length + ' lines  ' + Buffer.byteLength(md) + 'B');
console.log('steps: ' + stepNo + ' (excluded: ' + excluded.failed + ' failed, ' + excluded.pending + ' pending, ' + excluded.git + ' read-only git)');
