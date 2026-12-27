'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const PARK = path.join(__dirname, '..', 'bin', 'park.js');
const temp = (name = 'pn-') => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));

function world(t, { git = true } = {}) {
  const top = temp('pn with space-');
  const dir = path.join(top, 'my "project" é');
  const notes = path.join(top, 'notes');
  fs.mkdirSync(path.join(dir, 'sub folder'), { recursive: true });
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const env = { ...process.env, PARKING_NOTE_HOME: notes, GIT_CONFIG_GLOBAL: path.join(top, 'none'), GIT_CONFIG_SYSTEM: path.join(top, 'none') };
  delete env.CLAUDE_PROJECT_DIR;
  const w = {
    top, dir, notes, env,
    git: (...a) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: dir, env, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, r.stderr);
      return r.stdout;
    },
    write: (f, s) => fs.writeFileSync(path.join(dir, f), s),
    commit: (m) => { w.git('add', '-A'); w.git('commit', '-q', '--allow-empty', '-m', m); },
    park: (a = [], o = {}) => spawnSync(process.execPath, [PARK, ...a], { cwd: dir, env, encoding: 'utf8', ...o }),
    hook: (tool, ev, input, o = {}) => {
      const r = spawnSync(process.execPath, [PARK, 'hook', tool, ev], { cwd: top, env, encoding: 'utf8', input: typeof input === 'string' ? input : JSON.stringify({ cwd: dir, ...input }), ...o });
      assert.strictEqual(r.status, 0);
      return r.stdout ? JSON.parse(r.stdout) : null;
    },
    files: () => (fs.existsSync(notes) ? fs.readdirSync(notes) : []),
    saved: () => w.files().filter((f) => /[0-9a-f]{16}\.json$/.test(f)).flatMap((f) => JSON.parse(fs.readFileSync(path.join(notes, f), 'utf8')).notes),
  };
  if (git) { w.git('init', '-q', '-b', 'main'); w.write('a.txt', '1\n'); w.write('b.txt', '1\n'); w.commit('first'); }
  return w;
}

const HARD = ['say "hi" & \'bye\' `x` $HOME %PATH% * \\n', 'emoji 🅿️ 👩‍💻 日本語 é', '--force push later', '-n', 'one\n  two\n\nthree', '  spaces kept  ', '../../etc; rm -rf /'];
for (const line of HARD) {
  test(`keeps the exact words: ${JSON.stringify(line)}`, (t) => {
    const w = world(t);
    assert.strictEqual(w.park([line]).status, 0);
    assert.strictEqual(w.saved()[0].text, line);
    for (const part of line.split('\n')) assert.ok(w.park().stdout.includes(part));
  });
  test(`keeps the exact words through the Claude hook: ${JSON.stringify(line)}`, (t) => {
    const w = world(t);
    const out = w.hook('claude', 'prompt', { command_name: 'park', command_args: line });
    assert.strictEqual(out.decision, 'block');
    assert.strictEqual(w.saved()[0].text, line);
  });
}

test('command words: notes that only start like a command are notes', (t) => {
  const w = world(t);
  w.park(['done with auth, next: tests']);
  w.park(['list', 'the', 'failing', 'tests']);
  w.park(['install', 'the', 'new', 'driver']);
  w.park(['--', 'done']);
  assert.deepStrictEqual(w.saved().map((n) => n.text), ['done with auth, next: tests', 'list the failing tests', 'install the new driver', 'done']);
  assert.notStrictEqual(w.park(['install', 'claud']).status, 0);
  assert.strictEqual(w.saved().length, 4);
});

test('empty line is refused', (t) => {
  const w = world(t);
  assert.strictEqual(w.park(['  ']).status, 1);
  assert.strictEqual(w.saved().length, 0);
});

test('shows from a subfolder, with new commits and titles', (t) => {
  const w = world(t);
  w.park(['next thing']);
  for (const m of ['c1', 'c2', 'c3', 'c4']) w.commit(m);
  const out = w.park([], { cwd: path.join(w.dir, 'sub folder') }).stdout;
  assert.match(out, /next thing/);
  assert.match(out, /4 new commits:\n\s+- c4\n\s+- c3\n\s+- c2\n\s+- and 1 more/);
});

test('files are compared with the moment of the note, not with the last commit', (t) => {
  const w = world(t);
  w.write('a.txt', 'dirty before\n');
  w.write('new.txt', 'untracked before\n');
  w.park(['x']);
  assert.match(w.park().stdout, /Nothing changed/);
  w.write('b.txt', 'edited after\n');
  assert.match(w.park().stdout, /1 file changed: b\.txt/);
  w.commit('commit everything, contents unchanged for a.txt and new.txt');
  assert.match(w.park().stdout, /1 file changed: b\.txt/);
  w.write('a.txt', 'dirty again\n');
  fs.unlinkSync(path.join(w.dir, 'new.txt'));
  assert.match(w.park().stdout, /3 files changed: a\.txt, b\.txt, new\.txt/);
  w.write('a.txt', 'dirty before\n');
  w.write('new.txt', 'untracked before\n');
  w.write('b.txt', '1\n');
  assert.doesNotMatch(w.park().stdout, /changed:/);
});

test('odd file names, links and large files', (t) => {
  const w = world(t);
  const odd = process.platform === 'win32' ? ['sp ace.txt'] : ['new\nline.txt', '"quote".txt', 'sp ace.txt', '-dash'];
  for (const f of odd) w.write(f, 'x');
  w.write('big.bin', Buffer.alloc(9 * 1024 * 1024, 1));
  if (process.platform !== 'win32') fs.symlinkSync('a.txt', path.join(w.dir, 'link'));
  w.park(['x']);
  assert.match(w.park().stdout, /Nothing changed/);
  w.commit('all of them');
  assert.doesNotMatch(w.park().stdout, /files? changed/);
  for (const f of odd) w.write(f, 'y');
  assert.match(w.park().stdout, new RegExp(`${odd.length} files? changed`));
});

test('branch switch, and history that was rewritten', (t) => {
  const w = world(t);
  w.commit('second');
  w.park(['x']);
  w.git('checkout', '-q', '-b', 'other', 'HEAD~1');
  w.commit('on other');
  let out = w.park().stdout;
  assert.match(out, /Branch: now other, was main/);
  assert.match(out, /1 commit here that you did not have then:\n\s+- on other/);
  w.git('checkout', '-q', 'main');
  w.git('reset', '-q', '--hard', 'HEAD~1');
  out = w.park().stdout;
  assert.match(out, /moved back/);
});

test('repository without commits, then a first commit', (t) => {
  const w = world(t, { git: false });
  w.git('init', '-q', '-b', 'main');
  w.write('a', '1');
  w.park(['x']);
  assert.match(w.park().stdout, /Nothing changed|parked this/);
  w.commit('very first');
  const out = w.park().stdout;
  assert.match(out, /1 new commit:\n\s+- very first/);
  assert.doesNotMatch(out, /file changed/);
});

test('no git: only the time; subfolder finds the parent note', (t) => {
  const w = world(t, { git: false });
  w.park(['plain folder']);
  const out = w.park([], { cwd: path.join(w.dir, 'sub folder') }).stdout;
  assert.match(out, /You parked this just now:\n\s+plain folder\n$/);
});

test('git missing: note is still saved and shown', (t) => {
  const w = world(t);
  const env = { ...w.env, PATH: path.join(w.top, 'nothing'), Path: path.join(w.top, 'nothing') };
  assert.strictEqual(w.park(['x'], { env }).status, 0);
  assert.match(w.park([], { env }).stdout, /x\n$/);
});

test('slow git cannot hold up a hook', { skip: process.platform === 'win32' }, (t) => {
  const w = world(t);
  w.park(['x']);
  const bin = path.join(w.top, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
  const t0 = Date.now();
  const out = w.hook('claude', 'session-start', { source: 'startup' }, { env: { ...w.env, PATH: `${bin}:${process.env.PATH}` } });
  assert.match(out.systemMessage, /x/);
  assert.ok(Date.now() - t0 < 4000, `${Date.now() - t0} ms`);
});

test('done with a bad number clears nothing and saves nothing', (t) => {
  const w = world(t);
  for (const x of ['one', 'two', 'three']) w.park([x]);
  for (const a of [['-1'], ['0'], ['1.5'], ['+1'], ['1', '2'], ['1,2']]) {
    const r = w.park(['done', ...a]);
    assert.strictEqual(r.status, 1, a.join());
    assert.match(r.stderr, /Nothing was cleared or saved/);
    assert.match(w.hook('claude', 'prompt', { command_name: 'park', command_args: `done ${a.join(' ')}` }).reason, /Nothing was cleared or saved/);
  }
  assert.strictEqual(w.saved().length, 3);
  w.park(['--', 'done', '-1']);
  w.hook('claude', 'prompt', { command_name: 'park', command_args: '-- done -2' });
  assert.deepStrictEqual(w.saved().map((n) => n.text), ['one', 'two', 'three', 'done -1', 'done -2']);
});

test('done clears all, or one by number, and says what it cleared', (t) => {
  const w = world(t);
  for (const x of ['one', 'two', 'three']) w.park([x]);
  assert.match(w.park().stdout, /3 parked notes/);
  assert.match(w.park(['done', '2']).stdout, /two/);
  assert.strictEqual(w.park(['done', '9']).status, 1);
  assert.strictEqual(w.park(['done', '0']).status, 1);
  assert.deepStrictEqual(w.saved().map((n) => n.text), ['one', 'three']);
  assert.match(w.park(['done']).stdout, /one\n\s+three/);
  assert.match(w.park().stdout, /No parked notes/);
});

test('list shows every project', (t) => {
  const w = world(t);
  w.park(['here']);
  const other = path.join(w.top, 'other');
  fs.mkdirSync(other);
  w.park(['there'], { cwd: other });
  assert.match(w.park(['list'], { cwd: w.top }).stdout, /here[\s\S]*there|there[\s\S]*here/);
});

test('40 parks at the same time all survive', async (t) => {
  const w = world(t);
  const codes = await Promise.all(Array.from({ length: 40 }, (_, i) => new Promise((ok) => {
    spawn(process.execPath, [PARK, `note ${i}`], { cwd: w.dir, env: w.env, stdio: 'ignore' }).on('close', ok);
  })));
  assert.ok(codes.every((c) => c === 0), codes.join());
  assert.strictEqual(new Set(w.saved().map((n) => n.text)).size, 40);
  assert.ok(!w.files().some((f) => /\.(lock|tmp)/.test(f)), w.files().join());
});

test('a lock left by a dead process does not block forever', (t) => {
  const w = world(t);
  w.park(['first']);
  const lock = path.join(w.notes, `${w.files()[0]}.lock`);
  fs.writeFileSync(lock, 'dead');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(lock, old, old);
  assert.strictEqual(w.park(['second']).status, 0);
  assert.strictEqual(w.saved().length, 2);
});

for (const bad of ['', '{"version":1,"notes":', 'null', '[]', '{"notes":5}', '{"version":1,"notes":[null,{"id":1}]}']) {
  test(`damaged notes file is reported, kept aside, and never breaks a hook: ${JSON.stringify(bad)}`, (t) => {
    const w = world(t);
    w.park(['x']);
    const file = path.join(w.notes, w.files()[0]);
    fs.writeFileSync(file, bad);
    assert.match(w.hook('claude', 'session-start', { source: 'startup' }).systemMessage, /damaged/);
    assert.match(w.park(['after']).stdout, /A copy is in/);
    const kept = w.files().find((f) => f.includes('.damaged-'));
    assert.strictEqual(fs.readFileSync(path.join(w.notes, kept), 'utf8'), bad);
    assert.deepStrictEqual(w.saved().map((n) => n.text), ['after']);
  });
}

test('a notes folder that cannot be used: the hook says NOT saved', (t) => {
  const w = world(t);
  fs.writeFileSync(w.notes, 'a file, not a folder');
  assert.match(w.hook('claude', 'prompt', { command_name: 'park', command_args: 'x' }).reason, /^NOT saved/);
  assert.strictEqual(w.hook('claude', 'session-start', { source: 'startup' }), null);
});

test('notes are private to the user', { skip: process.platform === 'win32' }, (t) => {
  const w = world(t);
  w.park(['x']);
  assert.strictEqual(fs.statSync(w.notes).mode & 0o777, 0o700);
  assert.strictEqual(fs.statSync(path.join(w.notes, w.files()[0])).mode & 0o777, 0o600);
});

test('escape codes never reach the screen; the stored words stay exact', (t) => {
  const w = world(t);
  const evil = 'red \x1b[31mtext\x1b]0;title\x07 \x9b2J\u202eback\x08';
  w.park([evil]);
  assert.strictEqual(w.saved()[0].text, evil);
  w.write('c\x1b[2J.txt', 'x');
  w.commit('title \x1b[2J\x1b]52;c;aGk=\x07end');
  const all = [w.park().stdout, w.park(['list']).stdout, w.hook('claude', 'session-start', { source: 'startup' }).systemMessage, w.park(['done']).stdout].join('');
  assert.doesNotMatch(all, /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e]/);
  assert.match(all, /red text back/);
  assert.match(all, /title end/);
});

const fake = (...parts) => parts.join(''); // so this file does not itself look like it holds keys
const SECRETS = ['password: hunter2x', 'db password is Tr0ub4dor', 'api_key=abcdef123456', fake('AK', 'IA', 'ABCDEFGHIJKLMNOP'), fake('use gh', 'p_', 'a'.repeat(36)), fake('sk', '-proj-', 'abcdefghij1234567890'), 'postgres://me:pw@host/db', fake('-----BEGIN RSA ', 'PRIVATE KEY-----')];
for (const s of SECRETS) test(`warns and does not store: ${s.slice(0, 14)}`, (t) => {
  const w = world(t);
  const r = w.park([s]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /NOT saved/);
  assert.ok(!r.stderr.includes(s));
  assert.match(w.hook('claude', 'prompt', { command_name: 'park', command_args: s }).reason, /NOT saved/);
  assert.strictEqual(w.saved().length, 0);
  assert.strictEqual(w.park(['--anyway', s]).status, 0);
  assert.strictEqual(w.saved()[0].text, s);
});
test('ordinary lines are not taken for passwords', (t) => {
  const w = world(t);
  const fine = ['fix the password reset flow', 'token refresh fails after 1 hour', 'look at commit 2465addb5900f6fe9c6a0affb0b6538f959f9d01', 'src/components/Billing/InvoiceTable.test.tsx line 42', 'see https://example.com/a/b?c=d', 'password: show the error under the field'];
  for (const f of fine) assert.strictEqual(w.park([f]).status, 0, f);
});

test('hooks are silent when there is nothing to say', (t) => {
  const w = world(t);
  assert.strictEqual(w.hook('claude', 'session-start', { source: 'startup' }), null);
  w.park(['x']);
  assert.strictEqual(w.hook('claude', 'session-start', { source: 'compact' }), null);
  assert.strictEqual(w.hook('claude', 'prompt', { command_name: 'other', command_args: 'x' }), null);
  assert.strictEqual(w.hook('codex', 'prompt', { prompt: 'parking lots in Oslo' }), null);
  assert.strictEqual(w.hook('codex', 'prompt', { prompt: '/parker x' }), null);
  for (const junk of ['', 'not json', '[]', '7', 'null']) assert.strictEqual(w.hook('claude', 'session-start', junk), null);
  assert.strictEqual(w.hook('claude', 'nosuch', {}), null);
});

test('the note goes to the person, never into the model context', (t) => {
  const w = world(t);
  w.park(['private words']);
  for (const tool of ['claude', 'codex', 'gemini']) {
    assert.deepStrictEqual(Object.keys(w.hook(tool, 'session-start', { source: 'resume' })), ['systemMessage']);
  }
});

test('each tool gets its own answer shape', (t) => {
  const w = world(t);
  assert.strictEqual(w.hook('codex', 'prompt', { prompt: 'park:  two "spaces"' }).decision, 'block');
  assert.strictEqual(w.hook('gemini', 'prompt', { prompt: '/park g' }).decision, 'deny');
  const c = w.hook('cursor', 'prompt', { prompt: 'park: c', cwd: undefined, workspace_roots: [w.dir] });
  assert.strictEqual(c.continue, false);
  assert.match(c.user_message, /Parked/);
  assert.match(w.hook('opencode', 'prompt', { arguments: 'o' }).message, /Parked/);
  assert.strictEqual(w.hook('gemini', 'BeforeAgent', { prompt: 'parking-note-save: g2' }).decision, 'deny');
  const wrapped = 'The user explicitly invoked the "/park" skill. Follow its instructions now.\n\n<skill-context name="park">\n<!-- parking-note:managed-file -->\ntext\n\nARGUMENTS: it\'s "p"\n</skill-context>';
  assert.strictEqual(w.hook('copilot', 'userPromptSubmitted', { prompt: wrapped }).decision, 'block');
  assert.strictEqual(w.hook('copilot', 'sessionStart', { source: 'resume' }), null);
  assert.deepStrictEqual(w.saved().map((n) => n.text), [' two "spaces"', 'g', 'c', 'o', 'g2', 'it\'s "p"']);
});

test('input recorded from Claude Code 2.1.358 (plugin command, no words) shows the notes', (t) => {
  const w = world(t);
  w.park(['recorded']);
  const out = w.hook('claude', 'prompt', { session_id: 'x', permission_mode: 'auto', hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'parking-note:park', command_args: '', command_source: 'plugin', prompt: '/parking-note:park' });
  assert.match(out.reason, /recorded/);
});

test('a host that never closes stdin is not waited for', async (t) => {
  const w = world(t);
  const p = spawn(process.execPath, [PARK, 'hook', 'claude', 'session-start'], { cwd: w.dir, env: w.env });
  const t0 = Date.now();
  const code = await new Promise((ok) => p.on('close', ok));
  assert.strictEqual(code, 0);
  assert.ok(Date.now() - t0 < 4000);
});
