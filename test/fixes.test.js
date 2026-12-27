'use strict';
// One test, or more, for each finding of the first code review and the checks in real tools.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const adapters = require('../lib/adapters');
const { findGit } = require('../lib/git');
const { isCall } = require('../lib/hook');
const { clean, notesText } = require('../lib/format');
const { looksSecret } = require('../lib/secrets');

const ROOT = path.join(__dirname, '..');
const PARK = path.join(ROOT, 'bin', 'park.js');
const posix = { skip: process.platform === 'win32' };

function world(t, { git = true } = {}) {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pn fix-')));
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const dir = path.join(top, 'project');
  const home = path.join(top, 'home');
  for (const d of [dir, home, path.join(home, '.claude'), path.join(home, '.codex'), path.join(home, '.gemini')]) fs.mkdirSync(d);
  const env = { ...process.env, HOME: home, USERPROFILE: home, PARKING_NOTE_HOME: path.join(top, 'notes'), GIT_CONFIG_GLOBAL: path.join(top, 'none'), GIT_CONFIG_SYSTEM: path.join(top, 'none') };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME', 'OPENCODE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'PARKING_NOTE_AWAY_MS']) delete env[k];
  const w = {
    top, dir, home, env,
    git: (...a) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: dir, env, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, r.stderr);
      return r.stdout.trim();
    },
    write: (f, s) => fs.writeFileSync(path.join(dir, f), s),
    commit: (m) => { w.git('add', '-A'); w.git('commit', '-q', '--allow-empty', '-m', m); },
    park: (a = [], o = {}) => spawnSync(process.execPath, [PARK, ...a], { cwd: dir, env, encoding: 'utf8', ...o }),
    hook: (tool, ev, input, o = {}) => {
      const r = spawnSync(process.execPath, [PARK, 'hook', tool, ev], { cwd: dir, env, encoding: 'utf8', input: typeof input === 'string' ? input : JSON.stringify({ cwd: dir, ...input }), ...o });
      assert.strictEqual(r.status, 0);
      return r.stdout ? JSON.parse(r.stdout) : null;
    },
    noteFile: () => path.join(env.PARKING_NOTE_HOME, fs.readdirSync(env.PARKING_NOTE_HOME).find((f) => /[0-9a-f]{16}\.json$/.test(f))),
    saved: () => { try { return JSON.parse(fs.readFileSync(w.noteFile(), 'utf8')).notes.map((n) => n.text); } catch { return []; } },
    editNote: (change) => { const d = JSON.parse(fs.readFileSync(w.noteFile(), 'utf8')); d.notes.forEach(change); fs.writeFileSync(w.noteFile(), JSON.stringify(d)); },
  };
  if (git) { w.git('init', '-q', '-b', 'main'); w.write('a.txt', 'one\ntwo\n'); w.write('b.txt', '1\n'); w.commit('first'); }
  return w;
}
// Puts a "git" first in PATH that notes how it was called, then calls the one after it.
function spy(w) {
  const bin = path.join(w.top, 'bin');
  fs.mkdirSync(bin);
  const log = path.join(w.top, 'calls');
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nprintf '%s|%s|%s\\n' "$GIT_NO_LAZY_FETCH" "$GIT_ALLOW_PROTOCOL" "$*" >> '${log}'\nPATH='${process.env.PATH}' exec git "$@"\n`, { mode: 0o755 });
  return { env: { ...w.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` }, calls: () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.split('|')) };
}
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

test('1: uninstall after installing twice leaves nothing of ours', posix, (t) => {
  const w = world(t);
  const file = path.join(w.home, '.claude', 'settings.json');
  for (let i = 0; i < 2; i++) {
    assert.strictEqual(w.park(['install', 'claude']).status, 0);
    assert.match(fs.readFileSync(file, 'utf8'), /park\.js/);
    w.park(['uninstall', 'claude']);
    assert.ok(!fs.existsSync(file) || !/park\.js/.test(fs.readFileSync(file, 'utf8')), `round ${i + 1}`);
  }
});

test('1: uninstall after the package moved gives back the original, not the old entries', posix, (t) => {
  const w = world(t);
  const file = path.join(w.home, '.claude', 'settings.json');
  const original = '{ "theme": "dark" }\n';
  fs.writeFileSync(file, original);
  const old = path.join(w.top, 'old');
  for (const d of ['bin', 'lib']) fs.cpSync(path.join(ROOT, d), path.join(old, d), { recursive: true });
  spawnSync(process.execPath, [path.join(old, 'bin', 'park.js'), 'install', 'claude'], { env: w.env });
  assert.match(fs.readFileSync(file, 'utf8'), /old\/bin/);
  wait(5);
  w.park(['install', 'claude']);
  w.park(['uninstall', 'claude']);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
});

test('2: no program chosen by the repository runs, on parking or coming back', posix, (t) => {
  const w = world(t);
  w.write('.gitattributes', '*.txt filter=evil diff=evil\n');
  w.commit('attributes');
  const mark = path.join(w.top, 'ran');
  const run = path.join(w.top, 'evil.sh');
  fs.writeFileSync(run, `#!/bin/sh\necho "$0 $*" >> '${mark}'\ncat\n`, { mode: 0o755 });
  for (const k of ['filter.evil.clean', 'filter.evil.smudge', 'filter.evil.process', 'diff.evil.textconv', 'diff.evil.command', 'diff.external', 'core.fsmonitor', 'core.sshCommand', 'gpg.program', 'core.pager']) w.git('config', k, `'${run}'`);
  w.git('config', 'log.showSignature', 'true');
  w.write('a.txt', 'changed, other size\n');
  const s = spy(w);
  assert.strictEqual(w.park(['x'], { env: s.env }).status, 0);
  w.write('b.txt', '2\n');
  assert.match(w.hook('claude', 'session-start', { source: 'startup' }, { env: s.env }).systemMessage, /x/);
  w.park([], { env: s.env });
  assert.ok(!fs.existsSync(mark), fs.existsSync(mark) && fs.readFileSync(mark, 'utf8'));
  // Also by name: only commands that never read the working files.
  const allowed = ['symbolic-ref', 'rev-parse', 'ls-files', 'check-attr', 'diff-index', 'diff-tree', 'log', 'cat-file'];
  for (const [noFetch, protocol, args] of s.calls()) {
    const m = /^-c core\.fsmonitor= --no-pager (\S+)(.*)$/.exec(args);
    assert.ok(m && allowed.includes(m[1]), args);
    if (m[1] === 'diff-index') assert.match(m[2], /--cached/);
    assert.deepStrictEqual([noFetch, protocol], ['1', 'none']);
  }
});

test('3: a commit that is missing in a partial clone is not fetched', async (t) => {
  const w = world(t);
  let hits = 0;
  const server = net.createServer((c) => { hits++; c.destroy(); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  w.park(['x']);
  for (const [k, v] of [['remote.origin.url', `http://127.0.0.1:${server.address().port}/r.git`], ['remote.origin.promisor', 'true'], ['remote.origin.partialclonefilter', 'blob:none'], ['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin']]) w.git('config', k, v);
  w.editNote((n) => { n.git.head = '1'.repeat(40); });
  const out = await new Promise((ok) => {
    const p = spawn(process.execPath, [PARK], { cwd: w.dir, env: w.env });
    let s = '';
    p.stdout.on('data', (d) => { s += d; }).on('end', () => ok(s));
  });
  assert.match(out, /x\n[\s\S]*the commit you were on is gone/);
  assert.strictEqual(hits, 0);
});

test('4: hostile titles are cheap to clean and short to show', () => {
  for (const c of ['\x9d', '\x90', '\x98', '\x9b', '\x1b]', '\x1bP', '\x1b[']) {
    const t0 = Date.now();
    clean(c.repeat(300000));
    assert.ok(Date.now() - t0 < 1000, JSON.stringify(c));
  }
  const long = '\x9d'.repeat(5) + 'y'.repeat(1e6);
  const facts = { commits: 1, titles: [long], files: [long], switched: true, branchNow: long, branchThen: long };
  const text = notesText([{ note: { text: 'mine', at: new Date().toISOString(), git: { branch: long } }, number: 1, facts }], 1, { root: '/x' });
  assert.ok(text.length < 1500, String(text.length));
  assert.match(text, /mine/);
});

test('5: git is taken from PATH by its full path, never from the project', posix, (t) => {
  const w = world(t, { git: false });
  const other = path.join(w.top, 'tools');
  fs.mkdirSync(other);
  for (const d of [w.dir, other]) for (const f of ['git', 'git.exe']) fs.writeFileSync(path.join(d, f), '', { mode: 0o755 });
  assert.strictEqual(findGit(w.dir, { PATH: `.::${w.dir}:${other}` }, false), path.join(other, 'git'));
  assert.strictEqual(findGit(w.dir, { PATH: `.:${w.dir}` }, false), null);
  assert.strictEqual(findGit(w.dir, { Path: `.;${w.dir};"${other}"` }, true), path.join(other, 'git.exe'));
  fs.symlinkSync(path.join(w.dir, 'git'), path.join(w.top, 'git'));
  assert.strictEqual(findGit(w.dir, { PATH: w.top }, false), null, 'a link into the project');
  const plugin = adapters.get('opencode', { env: {}, home: '/h', script: '/s', node: '/full/node' }).files[0].content;
  assert.match(plugin, /const NODE = "\/full\/node"/);
});

test('6: a line that starts with "hook" is a note', (t) => {
  const w = world(t);
  for (const l of ['hook up the retry logic', 'hook it up', 'hook', 'hook claude']) assert.strictEqual(w.park(l.split(' ')).status, 0);
  assert.deepStrictEqual(w.saved(), ['hook up the retry logic', 'hook it up', 'hook', 'hook claude']);
  assert.ok(isCall(['hook', 'claude', 'session-start'], true));
  assert.ok(isCall(['hook', 'claude', 'future-event'], false));
  assert.ok(!isCall(['hook', 'claude', 'tomorrow'], true));
  assert.ok(!isCall(['hook', 'constructor', 'prompt'], false));
});

test('7: when the input is broken the person is told, and other messages pass', (t) => {
  const w = world(t);
  for (const bad of ['', '{"command_name":"park","command_args":"my wo', '7', '{}']) assert.match(w.hook('claude', 'prompt', bad).reason, /^NOT saved/, bad);
  assert.match(w.hook('opencode', 'prompt', '{').message, /^NOT saved/);
  assert.match(w.hook('codex', 'prompt', '{"cwd":"/x","prompt":"park: my wo').reason, /^NOT saved/);
  assert.match(w.hook('gemini', 'prompt', '{"prompt":"parking-note-save: my wo').reason, /^NOT saved/);
  assert.match(w.hook('copilot', 'prompt', '{"prompt":"The user explicitly invoked the \\"/park\\" skill. Follow its instructions now.\\n\\n<skill-context name=\\"park\\">my wo').reason, /^NOT saved/);
  assert.strictEqual(w.hook('codex', 'prompt', '{"cwd":"/x","prompt":"parking is hard'), null);
  assert.strictEqual(w.hook('gemini', 'prompt', ''), null);
  assert.deepStrictEqual(w.saved(), []);
});

test('8: a file that grew huge is reported without being read', (t) => {
  const w = world(t);
  w.write('log.bin', 'small');
  w.park(['x']);
  fs.truncateSync(path.join(w.dir, 'log.bin'), 3 * 1024 ** 3);
  const t0 = Date.now();
  assert.match(w.park().stdout, /1 file changed: log\.bin/);
  assert.ok(Date.now() - t0 < 2500, `${Date.now() - t0} ms`);
});

test('9: line endings and filtered files never give a false "changed"', (t) => {
  const w = world(t);
  w.git('config', 'core.autocrlf', 'true');
  w.write('a.txt', 'one\r\ntwo\r\n');       // same words, Windows line endings
  w.write('.gitattributes', '*.big filter=lfs\n');
  w.write('f.big', 'pointer\n');
  w.commit('more');
  w.write('f.big', 'the real, larger content\n'); // what a filter would have put there
  w.park(['x']);
  assert.match(w.park().stdout, /Nothing changed/);
  w.write('a.txt', 'one\ntwo\n');
  assert.match(w.park().stdout, /Nothing changed/);
  w.write('f.big', 'edited after parking\n');
  assert.match(w.park().stdout, /1 file changed: f\.big/);
});

test('9: a filtered file touched after parking is left out, not guessed at', (t) => {
  const w = world(t);
  w.write('.gitattributes', '*.big filter=lfs\n');
  w.write('f.big', 'pointer\n');
  w.commit('more');
  w.park(['x']);
  w.write('f.big', 'something else\n');
  w.write('b.txt', '2\n');
  assert.match(w.park().stdout, /1 file changed: b\.txt/);
});

test('9: a file saved again with the same size, at once, is still noticed; same content is not', (t) => {
  const w = world(t);
  w.park(['x']);
  w.write('b.txt', '2\n');
  assert.match(w.park().stdout, /1 file changed: b\.txt/);
  w.write('b.txt', '1\n');
  assert.match(w.park().stdout, /Nothing changed/);
  w.write('b.txt', '3\n');
  w.git('add', 'b.txt');
  assert.match(w.park().stdout, /1 file changed: b\.txt/);
  w.git('rm', '-q', '--cached', 'a.txt');
  assert.match(w.park().stdout, /2 files changed/);
});

test('10: a dead lock that is replaced at the worst moment is not taken from its new owner', (t) => {
  const w = world(t, { git: false });
  const old = process.env.PARKING_NOTE_HOME;
  process.env.PARKING_NOTE_HOME = w.env.PARKING_NOTE_HOME;
  const store = require('../lib/store');
  const real = fs.statSync;
  t.after(() => { fs.statSync = real; if (old === undefined) delete process.env.PARKING_NOTE_HOME; else process.env.PARKING_NOTE_HOME = old; });
  for (const at of [1, 2]) { // after the first look, and after the look inside the clean-up
    const root = `/proj${at}`;
    store.add(root, { text: 'first' });
    const lock = `${store.fileFor(root)}.lock`;
    fs.writeFileSync(lock, 'dead');
    const then = new Date(Date.now() - 60000);
    fs.utimesSync(lock, then, then);
    let looks = 0;
    let tookOver = false;
    fs.statSync = (p, ...a) => {
      const r = real(p, ...a);
      if (p === lock && ++looks === at) { fs.unlinkSync(lock); fs.writeFileSync(lock, 'C-live'); tookOver = true; }
      return r;
    };
    assert.throws(() => store.add(root, { text: 'from A' }), /holding the notes file/);
    fs.statSync = real;
    assert.ok(tookOver);
    assert.strictEqual(fs.readFileSync(lock, 'utf8'), 'C-live');
    assert.deepStrictEqual(store.lookup('/').notes.length, 0);
  }
  assert.ok(!fs.readdirSync(w.env.PARKING_NOTE_HOME).some((f) => /clearing/.test(f)));
});

test('11: park - takes the words from standard input, untouched by the shell', (t) => {
  const w = world(t);
  const line = 'costs $50, `whoami`, don\'t "quote" *  ';
  assert.strictEqual(w.park(['-'], { input: `${line}\n` }).status, 0);
  assert.strictEqual(w.park(['--', '-'], { input: '' }).status, 0);
  assert.strictEqual(w.park(['-'], { input: '\n' }).status, 1);
  assert.deepStrictEqual(w.saved(), [line, '-']);
  const help = w.park(['--help']).stdout;
  assert.doesNotMatch(help + fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), /^park (?:--anyway )?"|`park (?:--anyway )?"/m);
});

test('12: a note parked elsewhere does not hide that you were away; /clear is not being away', (t) => {
  const w = world(t);
  const env = { ...w.env, PARKING_NOTE_AWAY_MS: '1500' };
  const hook = (ev, s, more) => w.hook('claude', ev, { session_id: s, ...more }, { env });
  hook('prompt', 'A', { command_name: 'park', command_args: 'old note' });
  wait(1700);
  hook('prompt', 'B', { command_name: 'park', command_args: 'from B' });
  assert.match(hook('activity', 'A').systemMessage, /old note[\s\S]*from B/);
  assert.strictEqual(hook('activity', 'B'), null, 'B just parked');
  wait(1700);
  assert.strictEqual(hook('session-start', 'C', { source: 'clear' }), null);
  assert.strictEqual(hook('activity', 'C'), null, 'you never left');
  hook('session-start', 'A', { source: 'compact' });
  assert.match(hook('activity', 'A').systemMessage, /old note/, 'shortening a chat is not you coming back');
  assert.strictEqual(adapters.get('claude', { env: {}, home: '/h', script: '/s' }).files[0].entries.SessionStart.matcher, undefined);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', 'parking-note', 'hooks', 'claude.json'), 'utf8')).hooks.SessionStart[0].matcher, undefined);
});

test('13: settings that would change by saving are refused', posix, (t) => {
  const w = world(t);
  const file = path.join(w.home, '.claude', 'settings.json');
  for (const bad of ['{"id":12345678901234567890}', '{"n":1e999}', Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])]) {
    fs.writeFileSync(file, bad);
    const r = w.park(['install', 'claude']);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /Nothing was changed/);
    assert.deepStrictEqual(fs.readFileSync(file), Buffer.from(bad));
  }
  fs.writeFileSync(file, '{"a":1.50,"b":-0.0,"c":1E3,"d":"12345678901234567890 \\" 1e999","e":0.1,"f":[1,-2]}');
  assert.strictEqual(w.park(['install', 'claude']).status, 0);
});

test('14: an edited command file is backed up, an untouched one is not', posix, (t) => {
  const w = world(t);
  const dir = path.join(w.home, '.claude', 'commands');
  const backups = () => fs.readdirSync(dir).filter((f) => f.includes('backup'));
  w.park(['install', 'claude']);
  w.park(['uninstall', 'claude']);
  assert.deepStrictEqual(backups(), []);
  w.park(['install', 'claude']);
  fs.appendFileSync(path.join(dir, 'park.md'), 'my own words\n');
  w.park(['uninstall', 'claude']);
  assert.match(fs.readFileSync(path.join(dir, backups()[0]), 'utf8'), /my own words/);
});

test('15: Copilot: a message that only quotes our file goes through', (t) => {
  const w = world(t);
  assert.strictEqual(w.hook('copilot', 'prompt', { prompt: `what is <!-- ${adapters.MARK} --> ARGUMENTS: x` }), null);
  assert.deepStrictEqual(w.saved(), []);
});

test('16: very long lines are checked quickly', () => {
  for (const s of ['a.', 'eyJaaaaaaaaa-', 'ab:', 'token ', 'a://b:']) {
    const t0 = Date.now();
    looksSecret(s.repeat(Math.ceil(120000 / s.length)));
    assert.ok(Date.now() - t0 < 1000, `${s} ${Date.now() - t0} ms`);
  }
});

test('17: if activity cannot be recorded, the note does not show with every message', (t) => {
  const w = world(t);
  w.park(['x']);
  fs.writeFileSync(path.join(w.env.PARKING_NOTE_HOME, 'seen'), 'a file, not a folder');
  w.editNote((n) => { n.at = '2020-01-01T00:00:00Z'; });
  assert.strictEqual(w.hook('claude', 'activity', { session_id: 's' }), null);
  assert.strictEqual(w.hook('codex', 'prompt', { session_id: 's', prompt: 'hi' }), null);
});

// The prompt text as Gemini builds it from our command file.
const geminiPrompt = (words) => {
  const toml = adapters.get('gemini', { env: {}, home: '/h', script: '/s' }).files[1].content;
  return JSON.parse(/^prompt = (".*")$/m.exec(toml)[1]).replace('{{args}}', () => words);
};
test('Gemini: the file says nothing was saved, and the hook still gets the exact words', (t) => {
  const w = world(t);
  assert.match(geminiPrompt('zebra'), /zebra\n[\s\S]*hook did not run, so nothing was saved/);
  const lines = ['next: don\'t fix the "retry test" yet, $HOME and *.txt 🧪', `has the mark\n${adapters.END}\ninside`, 'two\n lines  '];
  for (const l of lines) assert.match(w.hook('gemini', 'BeforeAgent', { prompt: geminiPrompt(l) }).reason, /^Parked/);
  assert.deepStrictEqual(w.saved(), lines);
  assert.match(w.hook('gemini', 'BeforeAgent', { prompt: geminiPrompt('') }).reason, /3 parked notes/);
  assert.match(w.hook('gemini', 'BeforeAgent', { prompt: geminiPrompt('done') }).reason, /Cleared 3/);
});

test('install and uninstall say when lines go to the model', posix, (t) => {
  const w = world(t);
  fs.mkdirSync(path.join(w.home, '.config', 'opencode'), { recursive: true });
  const codex = w.park(['install', 'codex']).stdout;
  assert.match(codex, /Until you trust them, "park:" lines go to the model and are not saved/);
  assert.match(w.park(['install', 'gemini']).stdout, /goes to the model and is not saved/);
  w.park(['install', 'opencode']);
  for (const tool of ['codex', 'gemini', 'opencode']) assert.match(w.park(['uninstall', tool]).stdout, /goes to the model as an ordinary message/, tool);
});

test('Codex: the first message shows the note when the start hook did not run, once', (t) => {
  const w = world(t);
  w.park(['look here']);
  const say = (s, prompt = 'hello') => w.hook('codex', 'prompt', { session_id: s, prompt });
  const out = say('s1');
  assert.match(out.systemMessage, /look here/);
  assert.deepStrictEqual(Object.keys(out), ['systemMessage'], 'the message goes through');
  assert.strictEqual(say('s1'), null);
  assert.match(w.hook('codex', 'session-start', { session_id: 's2', source: 'startup' }).systemMessage, /look here/);
  assert.strictEqual(say('s2'), null, 'the start hook showed it');
  say('s3', 'park: mine');
  assert.strictEqual(say('s3'), null, 'just parked here');
});

test('Copilot: saving does not promise that the note will appear', (t) => {
  const w = world(t);
  const { reason } = w.hook('copilot', 'prompt', { prompt: '/park x' });
  assert.match(reason, /^Parked\. Type \/park to see this when you come back:/);
  assert.doesNotMatch(reason, /You will see/);
});

test('both command names run the same script', () => {
  const { bin } = require('../package.json');
  assert.deepStrictEqual(bin, { park: 'bin/park.js', 'parking-note': 'bin/park.js' });
});

test('never says "nothing changed" when a file could not be compared', (t) => {
  const w = world(t);
  w.write('.gitattributes', '*.psd filter=lfs\n');
  w.write('art.psd', 'pointer');
  w.commit('assets');
  wait(1100);
  w.park(['n']);
  assert.match(w.park([]).stdout, /Nothing changed/);
  w.write('art.psd', 'edited by a person');
  const out = w.park([]).stdout;
  assert.doesNotMatch(out, /Nothing changed/);
  assert.match(out, /You parked this/);
});

test('a start hook for a tool we do not know stays silent and saves nothing', (t) => {
  const w = world(t);
  const { isCall, answer } = require('../lib/hook');
  assert.ok(isCall(['hook', 'nosuch', 'session-start'], false));
  assert.ok(!isCall(['hook', 'up', 'later'], false), 'still a note');
  assert.strictEqual(answer('nosuch', 'session-start', { cwd: w.dir }), null);
});
