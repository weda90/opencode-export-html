#!/usr/bin/env node
// Checks a tutorial against the session export it claims to describe.
// Binary per claim: a quoted command must have run, a quoted output line must
// exist verbatim, and a file-creation step must use the method the session used.
//
//   node verify.mjs docs/tutorials/T03-serializers.md docs/sessions/T03-serializers-session.html
//
// Any supported export works (export-html, json, markdown). An export it cannot
// parse exits 2 instead of passing: a checker that finds nothing must not
// report success.

import { readFileSync } from 'node:fs';
import { parseSession, commandOf, norm, SHELL_TOOLS, EDIT_TOOLS } from './lib/session.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const [lessonPath, sessionPath] = positional;
if (!lessonPath || !sessionPath) {
  console.error('usage: node verify.mjs <lesson.md> <session.{html,json,md}> [--shell-tools shell,bash] [--edit-tools write,edit]');
  process.exit(2);
}

const shellTools = new Set((flag('shell-tools', SHELL_TOOLS.join(',')) ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
const editTools = new Set((flag('edit-tools', EDIT_TOOLS.join(',')) ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
const from = flag('from', null);
const to = flag('to', null);
const turnNum = (id) => Number(String(id).replace(/^T/, '').split('.')[0]);

let parsed;
try {
  parsed = parseSession(readFileSync(sessionPath, 'utf8'), sessionPath);
} catch (err) {
  console.error(`format    unreadable — ${sessionPath}: ${err.message}`);
  console.error('nothing was checked, so nothing can pass.');
  process.exit(2);
}
const { format, turns } = parsed;

const commands = [];
const outputs = [];
const wrote = new Set();
const writeToolsMissingContent = [];
const OK = new Set(['', 'completed', 'success', 'ok', 'done']);
const okStatus = (s) => OK.has(String(s || '').trim().toLowerCase());
for (const [t, turn] of turns.entries()) {
  for (const [k, tool] of turn.tools.entries()) {
    if (!okStatus(tool.status)) continue;
    const id = `T${t + 1}.${k + 1}`;
    const tn = turnNum(id);
    if ((from && tn < turnNum(from)) || (to && tn > turnNum(to))) continue;
    if (shellTools.has(tool.name)) commands.push({ id, cmd: norm(commandOf(tool)) });
    if (editTools.has(tool.name)) {
      const input = tool.input.map((r) => r.body).join('\n');
      const path = (input.match(/"(?:path|filePath|file)"\s*:\s*"([^"]+)"/) ?? [])[1]
        ?? (tool.summary.startsWith('/') ? tool.summary : '');
      if (path) wrote.add(path);
      // Validate write/create tools have content
      if (/^(write|create)$/i.test(tool.name) && (!tool.content || !tool.content.trim())) {
        writeToolsMissingContent.push({ id, path: tool.summary || path, tool });
      }
    }
    for (const r of tool.output) outputs.push({ id, body: norm(r.body) });
  }
}

const toolCount = turns.reduce((n, t) => n + t.tools.length, 0);
const header = [`lesson   ${lessonPath}`, `session  ${sessionPath}`, `format   ${format} · ${turns.length} turn(s) · ${toolCount} tool call(s)` + (from || to ? ` · range ${from || 'start'}-${to || 'end'}` : ''), ''];

if (format === 'unknown') {
  console.log(header.join('\n'));
  console.log('this export is not a supported format (export-html | json | markdown).');
  console.log('extract the steps by hand (rg over the export) instead of claiming a pass.');
  console.log('');
  console.log('VERDICT FAIL');
  process.exit(2);
}
if (!commands.length && !outputs.length) {
  console.log(header.join('\n'));
  console.log('the export was parsed but contained 0 commands and 0 outputs — nothing to check.');
  console.log('');
  console.log('VERDICT FAIL');
  process.exit(2);
}

// Check for write/create tools missing content
if (writeToolsMissingContent.length) {
  console.log(header.join('\n'));
  for (const wtc of writeToolsMissingContent) {
    console.log(`FAIL  write/create tool ${wtc.id} (${wtc.path}) has no content in the export`);
  }
  console.log('');
  console.log('VERDICT FAIL');
  process.exit(2);
}

const md = readFileSync(lessonPath, 'utf8');
const lines = md.split('\n');

// fenced blocks, with the heading they sit under and the line above them
const blocks = [];
let section = '';
let above = '';
let open = null;
lines.forEach((line, i) => {
  const fence = line.match(/^(`{3,})([a-z]*)\s*$/);
  if (fence && !open) {
    open = { tick: fence[1].length, lang: fence[2], start: i + 1, above, section, body: [] };
    return;
  }
  if (fence && open && fence[1].length === open.tick && !fence[2]) { blocks.push(open); open = null; return; }
  if (open) { open.body.push(line); return; }
  const heading = line.match(/^#{2,3}\s+(.*)$/);
  if (heading) section = heading[1];
  if (line.trim()) above = line;
});

const isSetup = (b) => /prereq|before you start|setup/i.test(b.section);
const claimsOutput = (b) => /^text|^console|^txt|^output/i.test(b.lang) || /\boutput\b/i.test(b.above);
const fails = [];
const warns = [];

// structural: header step claim vs actual ## Step count
// Only count ## Step headings that are real section headings — lines inside a
// fenced block (terminal output) can contain look-alikes and must not count.
let actual = 0;
let inFence = false;
for (const raw of lines) {
  if (/^(`{3,})/.test(raw)) { inFence = !inFence; continue; }
  if (!inFence && /^## Step /.test(raw)) actual++;
}
const claimed = (md.match(/Steps in this manual:\s*(\d+)/) ?? [])[1];
if (claimed && Number(claimed) !== actual) {
  fails.push({ line: 1, kind: 'structural', msg: `header claims ${claimed} steps but file has ${actual} ## Step headings`, text: `Steps in this manual: ${claimed}` });
}

// structural: front-matter session file should exist (absolute path, lesson dir, or docs/sessions/)
const fmSession = (md.match(/^session:\s*(.+)$/m) ?? [])[1]?.trim();
if (fmSession) {
  const base = fmSession.split('/').pop();
  const lessonDir = lessonPath.split('/').slice(0, -1).join('/');
  const docsRoot = lessonDir ? lessonDir.split('/').slice(0, -1).join('/') : '';
  const candidates = [];
  if (fmSession.startsWith('/')) candidates.push(fmSession);
  else {
    candidates.push(fmSession);
    if (lessonDir) candidates.push(lessonDir + '/' + fmSession);
  }
  if (docsRoot) candidates.push(docsRoot + '/sessions/' + base);
  const exists = candidates.some((p) => { try { readFileSync(p, 'utf8'); return true; } catch { return false; } });
  if (!exists) warns.push({ line: 1, kind: 'structural', msg: `session file referenced in front-matter not found: ${fmSession}`, text: fmSession });
}

// structural: a fence opened but never closed is a dangling/truncated tutorial
if (open) {
  fails.push({ line: open.start, kind: 'structural', msg: `fence opened at line ${open.start} is never closed (dangling at EOF)`, text: open.lang || '(no lang)' });
}
let checkedCommands = 0;
let checkedLines = 0;
let order = -1;
let outOfOrder = 0;
const outOfOrderLines = [];

for (const block of blocks) {
  const body = block.body.join('\n').replace(/^\n+|\n+$/g, '');
  if (!body.trim()) continue;
  const shellish = /^(bash|sh|shell|zsh)$/.test(block.lang);

  if (shellish) {
    const whole = norm(body.replace(/\\\n/g, ' '));
    const found = (s) => commands.find((c) => c.cmd === s || c.cmd.includes(s) || s.includes(c.cmd));
    const heredoc = body.match(/(?:cat|tee)\s*>+\s*([^\s<|]+)\s*<</);
    let hit = found(whole);
    let candidates = [whole];

    // a fence holding several commands is legitimate only if each line ran
    if (!hit && !heredoc) {
      candidates = body.split('\n').map((l) => norm(l)).filter((l) => l && !l.startsWith('#') && !l.endsWith('\\'));
      const missing = candidates.filter((l) => !found(l));
      if (missing.length) {
        const invented = heredoc && [...wrote].some((p) => p.endsWith(heredoc[1].replace(/^\.\//, '')));
        const why = invented
          ? `invented method — the session created ${heredoc[1]} with an editor tool, never a heredoc`
          : `command never ran in this session`;
        (isSetup(block) ? warns : fails).push({ line: block.start, kind: 'command', msg: why, text: missing[0].slice(0, 110) });
        continue;
      }
      hit = found(candidates[0]);
    }

    if (!hit) {
      const invented = heredoc && [...wrote].some((p) => p.endsWith(heredoc[1].replace(/^\.\//, '')));
      const why = invented
        ? `invented method — the session created ${heredoc[1]} with an editor tool, never a heredoc`
        : 'command never ran in this session';
      (isSetup(block) ? warns : fails).push({ line: block.start, kind: 'command', msg: why, text: whole.split('\n')[0].slice(0, 110) });
      continue;
    }
    checkedCommands += candidates.length;
    // the same command may have run several times; take the first occurrence
    // that does not move the lesson backwards through the session
    const all = commands.map((c, i) => ({ c, i }))
      .filter(({ c }) => whole === c.cmd || c.cmd.includes(whole) || whole.includes(c.cmd))
      .map(({ i }) => i);
    const idx = all.find((i) => i >= order) ?? all[0];
    if (idx < order) {
      outOfOrder++;
      outOfOrderLines.push(block.start);
    }
    order = Math.max(order, idx);
  } else if (claimsOutput(block)) {
    for (const raw of block.body) {
      const line = norm(raw);
      if (!line || /^(…|\.\.\.)$/.test(line)) continue;
      checkedLines++;
      if (!outputs.some((o) => o.body.includes(line))) {
        fails.push({ line: block.start, kind: 'output', msg: 'line not found in any tool output', text: line });
      }
    }
  }
}

const skipped = blocks.filter((b) => !/^(bash|sh|shell|zsh)$/.test(b.lang) && !claimsOutput(b) && b.body.join('').trim()).length;

console.log(header.join('\n'));
console.log(`commands  ${checkedCommands} checked · ${fails.filter((f) => f.kind === 'command').length} failed · ${warns.length} not in session`);
console.log(`outputs   ${checkedLines} lines · ${fails.filter((f) => f.kind === 'output').length} not verbatim`);
console.log(`order     ${outOfOrder ? `${outOfOrder} step(s) out of session order — lines ${outOfOrderLines.join(', ')}` : 'ok'}`);
console.log(`skipped   ${skipped} fenced block(s) not claiming to be terminal output`);
if (fails.length) {
  console.log('');
  for (const f of fails) console.log(`FAIL  line ${f.line}  ${f.msg}\n      ${f.text.slice(0, 110)}`);
}
if (warns.length) {
  console.log('');
  for (const w of warns) console.log(`WARN  line ${w.line}  ${w.msg} (outside Prerequisites)\n      ${w.text.slice(0, 110)}`);
}
console.log('');
console.log(fails.length ? 'VERDICT FAIL' : 'VERDICT PASS');
process.exit(fails.length ? 1 : 0);
