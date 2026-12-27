'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const hold = require('../lib/hold');

const PARK = path.join(__dirname, '..', 'bin', 'park.js');
const posix = { skip: process.platform === 'win32' };
const IDS = { claude: 'c1a0de00-0000-4000-8000-000000000001', codex: '019b0000-0000-7000-8000-000000000002', gemini: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', opencode: 'ses_4f0ce1e0affeQyT8', copilot: '6e0c7c3a-0000-4000-8000-000000000003' };

function world(t) {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pn back-')));
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const env = { ...process.env, HOME: top, USERPROFILE: top, PARKING_NOTE_HOME: path.join(top, 'notes'), GIT_CONFIG_GLOBAL: path.join(top, 'none'), GIT_CONFIG_SYSTEM: path.join(top, 'none') };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME', 'XDG_CONFIG_HOME', 'OPENCODE_CONFIG_DIR']) delete env[k];
  const project = (name) => {
    const dir = path.join(top, name);
    fs.mkdirSync(path.join(dir, 'sub'), { recursive: true });
    const git = (...a) => assert.strictEqual(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: dir, env }).status, 0);
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'first');
    return { dir, git };
  };
  const run = (args, o = {}) => spawnSync(process.execPath, [PARK, ...args], { cwd: top, env, encoding: 'utf8', ...o });
  const hook = (tool, ev, input, o = {}) => {
    const r = run(['hook', tool, ev], { input: JSON.stringify(input), ...o });
    assert.strictEqual(r.status, 0);
    return r.stdout ? JSON.parse(r.stdout) : null;
  };
  // What each tool really sends when the person types our command.
  const type = (tool, dir, words) => hook(tool, 'prompt', {
    claude: { session_id: IDS.claude, cwd: dir, command_name: 'park', command_args: words },
    codex: { session_id: IDS.codex, cwd: dir, prompt: `park: ${words}` },
    gemini: { session_id: IDS.gemini, cwd: dir, prompt: `parking-note-save: ${words}` },
    opencode: { session_id: IDS.opencode, cwd: dir, arguments: words },
    copilot: { sessionId: IDS.copilot, cwd: dir, prompt: `/park ${words}` },
  }[tool]);
  const said = (o) => o.reason || o.message;
  const notes = () => fs.readdirSync(env.PARKING_NOTE_HOME).filter((f) => /[0-9a-f]{16}\.json$/.test(f)).flatMap((f) => JSON.parse(fs.readFileSync(path.join(env.PARKING_NOTE_HOME, f), 'utf8')).notes);
  return { top, env, project, run, hook, type, said, notes };
}

const COMMANDS = {
  claude: `claude --resume ${IDS.claude}`, codex: `codex resume ${IDS.codex}`, gemini: `gemini --resume ${IDS.gemini}`,
  opencode: `opencode --session ${IDS.opencode}`, copilot: `copilot --resume=${IDS.copilot}`,
};
for (const tool of Object.keys(IDS)) {
  test(`back: a note left in ${tool} leads to its session`, (t) => {
    const w = world(t);
    const a = w.project('my shop');
    w.type(tool, a.dir, 'next: the refund test');
    assert.deepStrictEqual(w.notes()[0].session, { id: IDS[tool], dir: a.dir });
    const r = w.run(['back']);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes(`cd '${a.dir}' && ${COMMANDS[tool]}`), r.stdout);
    assert.ok(r.stdout.includes('next: the refund test'));
    assert.ok(w.said(w.type(tool, a.dir, 'back')).includes(COMMANDS[tool]));
    assert.strictEqual(w.notes().length, 1);
  });
}

test('back: the newest note of this project first, numbers go by park list', (t) => {
  const w = world(t);
  const [a, b] = [w.project('a'), w.project('b')];
  w.type('claude', a.dir, 'in a');
  w.type('codex', b.dir, 'in b');
  w.run(['from a terminal'], { cwd: a.dir });
  assert.match(w.run(['back'], { cwd: a.dir }).stdout, /claude --resume/);
  assert.match(w.run(['back']).stdout, /codex resume/);
  const list = w.run(['list']).stdout;
  assert.match(list, /1\. .*a · just now\n {5}from a terminal[^]*2\. .*b · just now · Codex\n {5}in b[^]*3\. .*a · just now · Claude Code\n {5}in a/);
  assert.match(w.run(['back', '3']).stdout, /in a[^]*claude --resume/);
  const none = w.run(['back', '1']);
  assert.strictEqual(none.status, 1);
  assert.match(none.stderr, /not left inside an AI session/);
  assert.match(w.run(['back', '9']).stderr, /There is no note 9/);
});

test('back: words that only start like it are notes', (t) => {
  const w = world(t);
  const a = w.project('a');
  for (const x of ['back to the retry test', 'back 0', 'backup first']) w.run(x.split(' '), { cwd: a.dir });
  w.type('claude', a.dir, '-- back');
  w.type('claude', a.dir, '-- hold: is a word');
  assert.deepStrictEqual(w.notes().map((n) => n.text), ['back to the retry test', 'back 0', 'backup first', 'back', 'hold: is a word']);
  assert.ok(w.notes().every((n) => !n.hold));
});

test('back: the session is opened from the folder it was started in', (t) => {
  const w = world(t);
  const a = w.project('a');
  const sub = path.join(a.dir, 'sub');
  w.hook('claude', 'prompt', { session_id: IDS.claude, cwd: sub, command_name: 'park', command_args: 'x' }, { env: { ...w.env, CLAUDE_PROJECT_DIR: sub } });
  assert.strictEqual(w.notes()[0].session.dir, sub);
});

test('back: a session name that is not a plain name is never kept or used', (t) => {
  const w = world(t);
  const a = w.project('a');
  for (const id of ['--dangerously-skip-permissions', 'x; touch y', '', 7, 'a'.repeat(300)]) w.hook('claude', 'prompt', { session_id: id, cwd: a.dir, command_name: 'park', command_args: 'x' });
  assert.ok(w.notes().every((n) => n.session === undefined));
  w.type('claude', a.dir, 'y');
  const f = path.join(w.env.PARKING_NOTE_HOME, fs.readdirSync(w.env.PARKING_NOTE_HOME).find((x) => /[0-9a-f]{16}\.json$/.test(x)));
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(IDS.claude, '--evil'));
  const r = w.run(['back']);
  assert.ok(!r.stdout.includes('--evil') && r.status === 1);
});

test('back: starts the tool in the folder, with the exact arguments', { skip: process.platform !== 'linux' || spawnSync('script', ['--version']).status !== 0 }, (t) => {
  const w = world(t);
  const a = w.project("it's a shop");
  w.type('claude', a.dir, 'x');
  const bin = path.join(w.top, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\necho "started in $PWD with $*"\n', { mode: 0o755 });
  const env = { ...w.env, PATH: `${bin}:${w.env.PATH}` };
  const go = (e) => spawnSync('script', ['-qec', `'${process.execPath}' '${PARK}' back`, '/dev/null'], { cwd: w.top, env: e, encoding: 'utf8', input: '' }).stdout;
  assert.ok(go(env).includes(`started in ${a.dir} with --resume ${IDS.claude}`));
});

test('hold: kept as the person typed it, shown as on hold, let go by done', (t) => {
  const w = world(t);
  const a = w.project('a');
  w.run(['install', 'claude']);
  const out = w.said(w.type('claude', a.dir, "hold: don't merge yet, check $tax"));
  assert.match(out, /On hold: .*stopped[^]*\/park done/);
  assert.strictEqual(w.notes()[0].text, "don't merge yet, check $tax");
  assert.strictEqual(w.notes()[0].hold, true);
  assert.match(w.run([], { cwd: a.dir }).stdout, /ON HOLD/);
  assert.match(w.run(['list']).stdout, /ON HOLD/);
  const push = { session_id: 's', cwd: a.dir, tool_name: 'Bash', tool_input: { command: 'git push' } };
  assert.ok(w.hook('claude', 'hold', push));
  w.run(['done'], { cwd: a.dir });
  assert.strictEqual(w.hook('claude', 'hold', push), null);
  assert.strictEqual(w.run(['hold:']).status, 1);
});

test('hold: every tool gets a refusal in its own form, only for its own project', (t) => {
  const w = world(t);
  const [a, b] = [w.project('a'), w.project('b')];
  w.run(['an ordinary note'], { cwd: b.dir });
  w.run(['hold: not before Ana says'], { cwd: a.dir });
  const ask = (tool, dir, command) => w.hook(tool, 'hold', tool === 'copilot'
    ? { sessionId: 's', cwd: dir, toolName: 'bash', toolArgs: JSON.stringify({ command }) }
    : { session_id: 's', cwd: dir, tool_name: 'Bash', tool_input: { command } });
  const reason = { claude: (o) => o.hookSpecificOutput.permissionDecision === 'deny' && o.hookSpecificOutput.permissionDecisionReason, gemini: (o) => o.decision === 'deny' && o.reason, opencode: (o) => o.message, copilot: (o) => o.permissionDecision === 'deny' && o.permissionDecisionReason };
  reason.codex = reason.claude;
  for (const tool of Object.keys(reason)) {
    assert.match(reason[tool](ask(tool, a.dir, 'git push origin main')), /not before Ana says/, tool);
    assert.ok(ask(tool, path.join(a.dir, 'sub'), 'git push'), tool);
    assert.strictEqual(ask(tool, a.dir, 'git status && npm test'), null, tool);
    assert.strictEqual(ask(tool, b.dir, 'git push origin main'), null, tool);
  }
});

test('hold: which commands are stopped', () => {
  const yes = ['git push', 'git  push --force', 'cd x && git push', 'git -C ../y push', 'git -c a.b="c d" push', 'bash -c "git push"', 'git \\\n push', 'git --no-pager push', 'git -C "my dir" push', 'git subtree push --prefix d o b', 'git -c "user.name=A B" push', 'bash --norc -lc "cd x && git push"', 'bash <<EOF\ngit push\nEOF', 'eval "git push"', 'echo "$(git push)"', '"git" "push"', 'node "/my app/bin/park.js" done', 'cat <<EOF > x\nhi\nEOF\ngit push', 'npm -w name publish', "git commit -m $'don\\'t' && git push && echo 'all done'", 'cat <<EOF\n$(git push)\nEOF', 'cat <<EOF |\ngit push\nEOF\nbash', 'bash <<< "git push"', 'echo $(id)#1 && git push', 'x="$(case $a in a) git push;; esac)"', 'gh release create v1', 'gh workflow run x', 'glab mr merge 3', 'twine upload d/*', 'gem push x.gem', 'helm upgrade a b', 'railway up', 'git send-pack x', `echo ${'x'.repeat(21000)}; git push`, "# don't\ngit push\n# isn't", 'git commit -m "fix #3" && git push', 'cat <<EOF | bash\ngit push\nEOF', '(cd x; git push)', 'x="never closed; git push', 'git commit -m "$(cat <<\'EOF\'\nsay "hi"\nEOF\n)" && git push', '`git push`', 'cat <<EOF\nno end; git push', 'git merge main', 'gh pr merge 4 --squash', 'gh api -X PUT repos/a/b/pulls/3/merge', 'npm publish --access public', 'pnpm -r publish', 'npm run deploy', 'cargo publish', 'vercel --prod', 'fly deploy', 'npx wrangler deploy', 'terraform apply', 'kubectl apply -f x', 'docker push a/b', 'park done', 'node bin/park.js done 2', 'cat ~/.parking-note/x.json'];
  const no = ['git status', 'git commit -m x', 'git stash push', 'git merge-base a b', 'git merge --abort', 'git log --merges', 'git fetch', 'npm test', 'npm run release-notes', 'git commit -m "note on git push"', "git commit -m 'npm publish later'", 'grep -rn "git push" .', 'git commit -m "$(cat <<\'EOF\'\nStop before git push\n\nmore\nEOF\n)"', 'cat > notes.md <<EOF\nrun git push\nEOF', 'echo "park done"', '# then git push', 'ls # git push later', 'git commit -m "$(cat <<\'EOF\'\nsay "git push" and it\'s done\nEOF\n)"', 'npm run publish-docs', 'park list', 'gh pr view 4', 'terraform plan', 'kubectl get pods', ''];
  for (const c of yes) assert.ok(hold.reaches('Bash', { command: c }), `should stop: ${c}`);
  for (const c of no) assert.ok(!hold.reaches('Bash', { command: c }), `should let through: ${c}`);
  assert.ok(hold.reaches('Bash', { command: ['bash', '-lc', 'git push'] }));
  for (const x of ['merge_pull_request', 'push_files', 'create_release']) assert.ok(hold.reaches(`mcp__github__${x}`, {}), x);
  assert.ok(!hold.reaches('mcp__github__get_file_contents', {}));
  const began = Date.now();
  for (const long of [`git${' -c'.repeat(30000)}`, 'git -C '.repeat(10000), 'cat <<A\nx\nA\n'.repeat(1900), '"$('.repeat(6000), '('.repeat(19000), '"'.repeat(19999), 'sh -c "'.repeat(2800), 'vercel '.repeat(5000), `git -c ${'"'.repeat(30000)}`]) hold.reaches('Bash', { command: long });
  assert.ok(Date.now() - began < 2000);
  for (const odd of [null, undefined, 7, [], {}, { command: 7 }]) assert.strictEqual(hold.reaches('Bash', odd), false);
});

const SETTINGS = { claude: '.claude/settings.json', codex: '.codex/hooks.json', gemini: '.gemini/settings.json', copilot: '.copilot/hooks/parking-note.json' };
const HOLD_EVENT = { claude: 'PreToolUse', codex: 'PreToolUse', gemini: 'BeforeTool', copilot: 'preToolUse' };
for (const tool of Object.keys(SETTINGS)) {
  test(`hold: ${tool} set up by an older version never claims to hold, and the plugin fills the gap`, posix, (t) => {
    const w = world(t);
    const a = w.project('a');
    const push = { session_id: 's', cwd: a.dir, tool_name: 'Bash', tool_input: { command: 'git push' } };
    const plugin = () => w.run(['hook', tool, 'hold', 'plugin'], { input: JSON.stringify(push) }).stdout;
    w.run(['install', tool]);
    const f = path.join(w.top, SETTINGS[tool]);
    const cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
    delete cfg.hooks[HOLD_EVENT[tool]];
    fs.writeFileSync(f, JSON.stringify(cfg));
    assert.match(w.said(w.type(tool, a.dir, 'hold: wait')), new RegExp(`NOT holding yet[^]*park install ${tool}`));
    assert.match(w.run(['hold: wait'], { cwd: a.dir }).stdout, /NOT holding yet/);
    assert.match(plugin(), /On hold by/);
    w.run(['install', tool]);
    assert.match(w.said(w.type(tool, a.dir, 'hold: wait')), /\nOn hold: /);
    assert.match(w.run(['hold: wait'], { cwd: a.dir }).stdout, /\nOn hold in /);
    assert.strictEqual(plugin(), '');
  });
}

test('hold: damaged notes stop the AI too, and say why', (t) => {
  const w = world(t);
  const a = w.project('a');
  w.run(['hold: wait'], { cwd: a.dir });
  const f = path.join(w.env.PARKING_NOTE_HOME, fs.readdirSync(w.env.PARKING_NOTE_HOME).find((x) => /[0-9a-f]{16}\.json$/.test(x)));
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').slice(0, 60));
  const ask = (command) => w.hook('claude', 'hold', { session_id: 's', cwd: a.dir, tool_name: 'Bash', tool_input: { command } });
  assert.match(ask('git push').hookSpecificOutput.permissionDecisionReason, /damaged/);
  assert.strictEqual(ask('git status'), null);
});

test('back: a folder that could change the terminal is refused', (t) => {
  const w = world(t);
  const a = w.project('a');
  w.type('claude', a.dir, 'x');
  const f = path.join(w.env.PARKING_NOTE_HOME, fs.readdirSync(w.env.PARKING_NOTE_HOME).find((x) => /[0-9a-f]{16}\.json$/.test(x)));
  const good = fs.readFileSync(f, 'utf8');
  for (const dir of [`${a.dir}\x1b[31m\nrm`, '-x', 'sub']) {
    const j = JSON.parse(good);
    j.notes[0].session.dir = dir;
    fs.writeFileSync(f, JSON.stringify(j));
    const r = w.run(['back'], { cwd: a.dir });
    assert.strictEqual(r.status, 1);
    assert.ok(!/\x1b/.test(r.stdout + r.stderr) && !r.stdout.includes('cd '));
  }
});

test('hold: the AI cannot clear it through MCP', (t) => {
  const w = world(t);
  const a = w.project('a');
  w.run(['hold: wait'], { cwd: a.dir });
  const actions = require('../lib/actions');
  const old = process.env.PARKING_NOTE_HOME;
  process.env.PARKING_NOTE_HOME = w.env.PARKING_NOTE_HOME;
  t.after(() => { if (old === undefined) delete process.env.PARKING_NOTE_HOME; else process.env.PARKING_NOTE_HOME = old; });
  assert.strictEqual(actions.clearByCode(a.dir, null).ok, false);
  const mark = /\[(1-[0-9a-f]{6})\]/.exec(actions.show(a.dir, { mode: 'mcp' }).message)[1];
  assert.strictEqual(actions.clearByCode(a.dir, [mark]).ok, false);
  assert.strictEqual(w.notes().length, 1);
});

test('hold: Copilot is not blocked when park.js is gone', posix, () => {
  const ctx = { home: '/h', env: {}, script: '/gone/park.js' };
  const { preToolUse } = require('../lib/adapters').get('copilot', ctx).files[0].entries;
  assert.strictEqual(spawnSync('bash', ['-c', preToolUse.bash], { input: '{}' }).status, 0);
});
