import { loadConversation, normalizeV2Messages, renderDocument } from "../plugins/export-session.ts";

const session = {
  id: "ses_button_test",
  title: "Button test session",
  model: { id: "local-14b", providerID: "lokal" },
  agent: "build",
  directory: "/tmp/proj",
  time: { created: 1700000000000, updated: 1700000001000 },
  tokens: { input: 5812, output: 1204, reasoning: 0 },
  cost: 0
};

const m2content = [
  { type: "reasoning", text: "Some reasoning about the problem" },
  { type: "text", text: "Here is my answer" },
  { type: "tool", id: "t1", name: "read", state: { status: "completed", input: { path: "/tmp/proj/src/http.rs" }, output: "", metadata: {} } },
  { type: "tool", id: "t2", name: "edit", state: { status: "completed", input: { path: "/tmp/proj/src/http.rs", oldString: "old", newString: "new" } }, metadata: { files: [{ path: "/tmp/proj/src/http.rs", action: "edited", patch: "@@ -10,6 +10,18 @@\n-    let resp = ...\n+    self.send_with_retry(...)\n" }] } }
];

const m4content = [
  { type: "tool", id: "t3", name: "bash", state: { status: "completed", input: { command: "cargo test" }, output: "test result: ok", metadata: {} } },
  { type: "reasoning", text: "Tests passed" },
  { type: "tool", id: "t4", name: "edit", state: { status: "completed", input: { path: "/tmp/proj/src/http.rs", oldString: "old", newString: "new" } }, metadata: { files: [{ path: "/tmp/proj/src/http.rs", action: "edited", patch: "@@ -1,4 +1,5 @@\n+use tokio::time::{sleep, Duration};\n" }] } },
  { type: "tool", id: "t5", name: "bash", state: { status: "completed", input: { command: "cargo test" }, output: "all tests pass", metadata: {} } },
  { type: "text", text: "Done" }
];

const messages = [
  { type: "user", id: "m1", time: { created: 1700000000000 }, text: "Hello world" },
  { type: "assistant", id: "m2", time: { created: 1700000000500, completed: 1700000000800 }, model: { id: "local-14b", providerID: "lokal" }, finish: "stop", content: m2content },
  { type: "user", id: "m3", time: { created: 1700000001000 }, text: "Run tests" },
  { type: "assistant", id: "m4", time: { created: 1700000001500, completed: 1700000001800 }, model: { id: "local-14b", providerID: "lokal" }, finish: "stop", content: m4content }
];

test("rail renderer: all buttons and structure present", async () => {
  const conv = await loadConversation(session, normalizeV2Messages(messages), { redact: false, includeReasoning: true });
  const doc = await renderDocument(conv, {}, "/tmp/proj");

  // Structure
  expect(doc).toContain('<aside class="rail" id="rail"');
  expect(doc).toContain('aria-label="Navigasi sesi"');
  expect(doc).toContain('<h2>Alur sesi</h2>');
  expect(doc).toContain('<h2>Tampilkan</h2>');
  expect(doc).toContain('<h2>File berubah</h2>');
  expect(doc).toContain('<h2>Shortcut</h2>');
  expect(doc).toContain('id="filters"');
  expect(doc).toContain('data-f="think"');
  expect(doc).toContain('data-f="tool"');
  expect(doc).toContain('data-f="diff"');
  expect(doc).toContain('data-f="term"');
  expect(doc).toContain('<div class="top">');
  expect(doc).toContain('id="menu"');
  expect(doc).toContain('id="q"');
  expect(doc).toContain('id="mode"');
  expect(doc).toContain('id="theme"');
  expect(doc).toContain('<main>');
  expect(doc).toContain('<div class="doc">');
  expect(doc).toContain('data-types=');

  // Reasoning
  expect(doc).toContain('<details class="think"');
  expect(doc).toContain('data-ev="think"');

  // Tool sections (tool and term - diff tested separately in export-session.test.ts)
  expect(doc).toContain('data-ev="tool"');
  expect(doc).toContain('data-ev="term"');
  expect(doc).toContain('<pre class="term"');

  // No old structure
  expect(doc).not.toContain('toolcard');

  // Shortcuts
  expect(doc).toContain('<kbd>j</kbd>');
  expect(doc).toContain('<kbd>k</kbd>');
  expect(doc).toContain('<kbd>r</kbd>');
  expect(doc).toContain('<kbd>/</kbd>');
  expect(doc).toContain('<kbd>d</kbd>');
  expect(doc).toContain('<kbd>t</kbd>');

  // JS behavior
  const jsMatch = doc.match(/<script>([\s\S]*)<\/script>/);
  const js = jsMatch ? jsMatch[1] : "";
  expect(js).toContain('function parseDiff');
  expect(js).toContain('function draw(');
  expect(js).toContain('toggleTheme');
  expect(js).toContain('setMode');
  expect(js).toContain('IntersectionObserver');
  expect(js).toContain('scrollIntoView');
  expect(js).toContain('hide-');
  expect(js).toContain('cb.dataset.f');
  expect(js).toContain("e.key === 'j'");
  expect(js).toContain("e.key === 'k'");
  expect(js).toContain("e.key === 'r'");
  expect(js).toContain("e.key === 'd'");
  expect(js).toContain("e.key === 't'");
  expect(js).toContain("e.key === '/'");
  expect(js).toContain("classList.toggle('open')");
  expect(js).toContain('#q');
  expect(js).toContain('#menu');
  expect(js).toContain('#theme');
  expect(js).toContain('#mode');
});
