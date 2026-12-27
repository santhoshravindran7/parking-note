'use strict';
// These tests work on text and on a neutral JSON file. They do not write any tool's real config.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { merged, unmerged, apply } = require('../lib/install');
const adapters = require('../lib/adapters');
const { diff } = require('../lib/diff');

const ctx = { env: {}, home: '/home/some one', script: "/opt/it's here/bin/park.js", platform: 'linux' };
const spec = (tool) => adapters.get(tool, ctx).files.find((f) => f.entries);
const jsonTools = ['claude', 'codex', 'copilot', 'gemini'];

const existing = {
  claude: '{\n    "theme": "dark", "list": [1, 2],\n    "hooks": { "SessionStart": [ { "hooks": [ { "type": "command", "command": "echo hi" } ] } ] }\n}',
  codex: '{"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"mine"}]}]}}\n',
  copilot: '{\r\n\t"version": 1,\r\n\t"hooks": { "userPromptSubmitted": [ { "type": "command", "command": "mine" } ] }\r\n}\r\n',
  gemini: '\uFEFF{ "ui": { "theme": "x" } }\n',
};
const bare = (s) => JSON.parse(s.replace(/^\uFEFF/, ''));

for (const tool of jsonTools) {
  test(`${tool}: keeps what is there, idempotent, uninstall restores byte for byte`, () => {
    const s = spec(tool);
    const before = existing[tool];
    const after = merged(before, s, tool);
    const a = bare(after);
    for (const [k, v] of Object.entries(bare(before))) if (k !== 'hooks') assert.deepStrictEqual(a[k], v);
    for (const [ev, list] of Object.entries(bare(before).hooks || {})) assert.deepStrictEqual(a.hooks[ev].slice(0, list.length), list);
    for (const ev of Object.keys(s.entries)) assert.ok(a.hooks[ev].length);
    assert.strictEqual(merged(after, s, tool), after);
    assert.strictEqual(unmerged(after, s, tool, [before]), before);
    assert.strictEqual(after.startsWith('\uFEFF'), before.startsWith('\uFEFF'));
    assert.strictEqual(/\r\n/.test(after), /\r\n/.test(before));
  });
  test(`${tool}: uninstall after later edits removes only ours`, () => {
    const s = spec(tool);
    const a = bare(merged(existing[tool], s, tool));
    a.addedLater = true;
    const ev = Object.keys(s.entries)[0];
    const group = a.hooks[ev].at(-1);
    if (group.hooks) group.hooks.push({ type: 'command', command: 'theirs, same group' });
    const left = bare(unmerged(JSON.stringify(a), s, tool, [existing[tool]]));
    assert.strictEqual(left.addedLater, true);
    assert.doesNotMatch(JSON.stringify(left), /park\.js/);
    if (group.hooks) assert.match(JSON.stringify(left), /theirs, same group/);
    for (const [e, list] of Object.entries(bare(existing[tool]).hooks || {})) assert.deepStrictEqual(left.hooks[e].slice(0, list.length), list);
  });
  test(`${tool}: new file is created, and removed again on uninstall`, () => {
    const s = spec(tool);
    const after = merged(null, s, tool);
    assert.ok(bare(after).hooks);
    assert.strictEqual(unmerged(after, s, tool), null);
  });
  test(`${tool}: moved install replaces the old entry`, () => {
    const old = adapters.get(tool, { ...ctx, script: '/old/bin/park.js' }).files.find((f) => f.entries);
    const after = merged(merged(existing[tool], old, tool), spec(tool), tool);
    assert.doesNotMatch(after, /\/old\/bin/);
    assert.strictEqual(after, merged(existing[tool], spec(tool), tool));
  });
}

test('files with comments, mistakes or odd shapes are refused, not rewritten', () => {
  for (const bad of ['{ // hi\n}', '{"a":1,}', '[]', '"x"', '{"hooks":[]}', '{"hooks":{"SessionStart":{}}}']) {
    assert.throws(() => merged(bad, spec('claude'), 'claude'), /Nothing was changed/, bad);
  }
});

test('paths with spaces and quotes stay one argument', () => {
  assert.strictEqual(spec('claude').entries.SessionStart.hooks[0].args[0], ctx.script);
  assert.match(spec('codex').entries.SessionStart.hooks[0].command, /^node '\/opt\/it'\\''s here\/bin\/park\.js' hook codex session-start$/);
  const win = adapters.get('codex', { ...ctx, platform: 'win32', script: 'C:\\Program Files\\park.js' }).files[0];
  assert.match(win.entries.SessionStart.hooks[0].command, /^node "C:\\Program Files\\park\.js" hook/);
});

test('writing: backup, mode kept, refuses if the file changed meanwhile', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pn-apply-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'some.json');
  fs.writeFileSync(file, 'old', { mode: 0o640 });
  fs.chmodSync(file, 0o640);
  apply([{ file, before: 'old', after: 'new', own: false }]);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'new');
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o640);
  const bak = fs.readdirSync(dir).filter((f) => f.includes('.parking-note-backup-'));
  assert.strictEqual(bak.length, 1);
  assert.strictEqual(fs.readFileSync(path.join(dir, bak[0]), 'utf8'), 'old');
  assert.throws(() => apply([{ file, before: 'old', after: 'x', own: false }]), /changed by something else/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), 'new');
});

test('the plugin folder command is the same file the installer writes', () => {
  const content = adapters.get('claude', ctx).files[1].content;
  assert.strictEqual(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'parking-note', 'commands', 'park.md'), 'utf8'), content);
});

test('diff marks added and removed lines', () => {
  assert.strictEqual(diff('a\nb\n', 'a\nc\n'), '  a\n- b\n+ c');
  assert.strictEqual(diff(null, 'x\n'), '+ x');
});
