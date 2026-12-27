'use strict';
// The manifests for npm, the MCP Registry and each tool's marketplace.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HOOKS = 'plugins/parking-note';
const MCP = 'plugins/parking-note-mcp';
const at = (f) => path.join(ROOT, f);
const text = (f) => fs.readFileSync(at(f), 'utf8');
const json = (f) => JSON.parse(text(f));
const pkg = json('package.json');
const posix = { skip: process.platform === 'win32' };

const plugins = {
  [HOOKS]: ['.claude-plugin', '.codex-plugin', '.plugin'],
  [MCP]: ['.claude-plugin', '.codex-plugin', '.cursor-plugin'],
};
const manifests = Object.entries(plugins).flatMap(([dir, kinds]) => kinds.map((k) => [dir, `${dir}/${k}/plugin.json`]));

test('every manifest parses and carries the version in package.json', () => {
  for (const [dir, f] of manifests) {
    const m = json(f);
    assert.strictEqual(m.version, pkg.version, f);
    assert.strictEqual(m.name, path.basename(dir), f);
    assert.strictEqual(m.homepage, pkg.homepage, f);
  }
  assert.strictEqual(json('gemini-extension.json').version, pkg.version);
  assert.strictEqual(json('gemini-extension.json').name, pkg.name);
  const s = json('server.json');
  assert.strictEqual(s.name, pkg.mcpName);
  assert.strictEqual(s.version, pkg.version);
  assert.ok(s.description.length <= 100, 'the registry allows 100 characters');
  const [p] = s.packages;
  assert.deepStrictEqual([p.identifier, p.version, p.transport.type, p.packageArguments[0].value], [pkg.name, pkg.version, 'stdio', 'mcp']);
  assert.match(text('CHANGELOG.md'), new RegExp(`^## ${pkg.version.replace(/\./g, '\\.')}$`, 'm'));
});

test('generated copies are up to date (run: npm run sync)', () => {
  const r = spawnSync(process.execPath, [at('scripts/sync.js'), '--check'], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `out of date:\n${r.stdout}${r.stderr}`);
});

test('files that a manifest names exist inside that plugin', () => {
  for (const [dir, f] of manifests) {
    const m = json(f);
    for (const ref of [m.icon, m.logo, m.hooks, m.skills, m.mcpServers, m.interface && m.interface.logo]) {
      if (ref === undefined) continue;
      const full = path.join(at(dir), ref);
      assert.ok(full.startsWith(at(dir) + path.sep) && fs.existsSync(full), `${f}: ${ref}`);
    }
  }
  const icon = fs.readFileSync(at(`${HOOKS}/.claude-plugin/icon.png`));
  const [w, h] = [icon.readUInt32BE(16), icon.readUInt32BE(20)];
  assert.ok(w === h && w >= 512 && w <= 2048, `${w}x${h}`);
});

test('marketplaces list plugins that exist, under their own names', () => {
  for (const f of ['.claude-plugin/marketplace.json', '.agents/plugins/marketplace.json', '.cursor-plugin/marketplace.json']) {
    for (const p of json(f).plugins) {
      const source = typeof p.source === 'string' ? p.source : p.source.path;
      const kind = { '.claude-plugin': '.claude-plugin', '.agents': '.codex-plugin', '.cursor-plugin': '.cursor-plugin' }[f.split('/')[0]];
      assert.strictEqual(json(path.join(source, kind, 'plugin.json')).name, p.name, f);
    }
  }
});

const hookFiles = {
  claude: [`${HOOKS}/hooks/claude.json`, HOOKS],
  codex: [`${HOOKS}/hooks/codex.json`, HOOKS],
  copilot: [`${HOOKS}/hooks/copilot.json`, HOOKS],
  gemini: ['hooks/hooks.json', '.'],
};

test('each hook file calls its own tool, as a plugin, through a file that is there', () => {
  for (const [tool, [f, dir]] of Object.entries(hookFiles)) {
    const handlers = Object.values(json(f).hooks).flat().flatMap((g) => g.hooks || [g]);
    assert.ok(handlers.length, f);
    for (const h of handlers) {
      const line = [h.command, h.bash, ...(h.args || [])].filter(Boolean).join(' ');
      const m = /\$\{(?:CLAUDE_PLUGIN_ROOT|PLUGIN_ROOT|extensionPath)\}\/(\S+park\.js)"? hook (\w+) \S+ plugin$/.exec(tool === 'copilot' ? line.replace(/ \|\| true$/, '') : line);
      assert.ok(m, line);
      assert.strictEqual(m[2], tool);
      assert.ok(fs.existsSync(path.join(at(dir), m[1])), m[1]);
    }
  }
  // Read by Claude Code and Codex without being named, in a format that is not theirs.
  assert.ok(!fs.existsSync(at(`${HOOKS}/hooks/hooks.json`)));
  // A bin/ or .mcp.json here would be picked up without anyone asking.
  assert.ok(!fs.existsSync(at(`${HOOKS}/bin`)) && !fs.existsSync(at(`${HOOKS}/.mcp.json`)));
});

test('the MCP plugin starts its own copy, never one from the project', () => {
  const entry = (f) => json(`${MCP}/${f}`).mcpServers['parking-note'];
  assert.deepStrictEqual(entry('.mcp.json'), { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/app/bin/park.js', 'mcp'] });
  // Codex does not fill in the plugin's path, but starts in the plugin's folder when asked.
  assert.deepStrictEqual(entry('mcp.codex.json'), { command: 'node', args: ['./app/bin/park.js', 'mcp'], cwd: '.' });
  assert.deepStrictEqual(entry('mcp.cursor.json'), { command: 'parking-note', args: ['mcp'] });
  assert.strictEqual(json(`${MCP}/.codex-plugin/plugin.json`).mcpServers, './mcp.codex.json');
  assert.strictEqual(json(`${MCP}/.cursor-plugin/plugin.json`).mcpServers, './mcp.cursor.json');
  const r = spawnSync(process.execPath, [at(`${MCP}/app/bin/park.js`), '--version'], { encoding: 'utf8' });
  assert.strictEqual(r.stdout.trim(), pkg.version);
});

test('the documents recommend the installed command, and warn about npx', () => {
  assert.doesNotMatch(text('docs/index.html'), /npx/);
  for (const f of ['README.md', 'docs/mcp.md']) assert.doesNotMatch(text(f), /"npx"|cmd: npx|-- npx/, f);
  for (const f of ['SECURITY.md', 'docs/mcp.md']) assert.match(text(f), /`npx`.*(?:first|current folder)/, f);
});

test('the hook plugin never brings the MCP server along', () => {
  for (const f of [...plugins[HOOKS].map((k) => `${HOOKS}/${k}/plugin.json`), 'gemini-extension.json']) assert.strictEqual(json(f).mcpServers, undefined, f);
});

test('the npm package holds what package.json points at, and nothing private', posix, () => {
  const r = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  const files = (Array.isArray(out) ? out[0] : Object.values(out)[0]).files.map((x) => x.path);
  for (const f of [pkg.main, ...Object.values(pkg.bin), 'README.md', 'LICENSE', ...fs.readdirSync(at('lib')).map((x) => `lib/${x}`)]) assert.ok(files.includes(f), f);
  assert.deepStrictEqual(files.filter((f) => !/^(?:bin|lib)\/|^(?:README|CHANGELOG)\.md$|^LICENSE$|^package\.json$|^opencode\.mjs$/.test(f)), []);
  assert.strictEqual(pkg.private, undefined);
  assert.strictEqual(pkg.dependencies, undefined);
});

test('workflows pin every action to a commit and hold no secrets', () => {
  for (const f of fs.readdirSync(at('.github/workflows'))) {
    const y = text(`.github/workflows/${f}`);
    for (const [, ref] of y.matchAll(/uses:\s*(\S+)/g)) assert.match(ref, /@[0-9a-f]{40}$/, f);
    assert.doesNotMatch(y, /secrets\./, f);
    assert.match(y, /^permissions:\n {2}contents: read$/m, f);
  }
});

test('links between the documents lead somewhere', () => {
  for (const f of ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/mcp.md', `${HOOKS}/README.md`, `${MCP}/README.md`]) {
    for (const [, to] of text(f).matchAll(/(?:\]\(|src=")(?!https?:|#)([^)"#]+)/g)) assert.ok(fs.existsSync(path.join(path.dirname(at(f)), to)), `${f}: ${to}`);
  }
  const link = /https:\/\/cursor\.com\/en\/install-mcp\?name=parking-note&config=([^)\s]+)/.exec(text('README.md'))[1];
  assert.deepStrictEqual(JSON.parse(Buffer.from(decodeURIComponent(link), 'base64')), { command: 'npx', args: ['-y', 'parking-note', 'mcp'] });
});

function world(t) {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pn pack-')));
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const env = { ...process.env, HOME: top, USERPROFILE: top, PARKING_NOTE_HOME: path.join(top, 'notes') };
  for (const k of ['CLAUDE_PROJECT_DIR', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'COPILOT_HOME', 'OPENCODE_CONFIG_DIR', 'XDG_CONFIG_HOME']) delete env[k];
  const run = (script, args, input) => spawnSync(process.execPath, [at(script), ...args], { cwd: top, env, encoding: 'utf8', input: input && JSON.stringify({ cwd: top, ...input }) });
  return {
    top, env, run,
    plugin: (tool, event, input) => run(tool === 'gemini' ? 'bin/park.js' : `${HOOKS}/app/bin/park.js`, ['hook', tool, event, 'plugin'], input).stdout,
    count: () => { try { return fs.readdirSync(env.PARKING_NOTE_HOME).filter((f) => f.endsWith('.json')).flatMap((f) => JSON.parse(fs.readFileSync(path.join(env.PARKING_NOTE_HOME, f), 'utf8')).notes).length; } catch { return 0; } },
  };
}

const COPILOT = (command) => `The user explicitly invoked the "${command}" skill. Follow its instructions now.\n\n<skill-context name="park">\nBase directory for this skill: /x\n\n<!-- parking-note:managed-file -->\nThe hook did not run.\n\n\nARGUMENTS: it's a line\n</skill-context>`;
const typed = {
  claude: { command_name: 'park', command_args: 'a line' },
  codex: { prompt: 'park: a line' },
  gemini: { prompt: 'parking-note-save: a line' },
  copilot: { prompt: COPILOT('/park') },
};
for (const [tool, input] of Object.entries(typed)) {
  test(`${tool}: a plugin works alone, and stays quiet while "park install" does the work`, posix, (t) => {
    const w = world(t);
    assert.match(w.plugin(tool, 'prompt', input), /Parked/);
    assert.strictEqual(w.count(), 1);
    assert.strictEqual(w.run('bin/park.js', ['install', tool]).status, 0);
    assert.strictEqual(w.plugin(tool, 'prompt', input), '');
    assert.strictEqual(w.plugin(tool, 'session-start', { session_id: 's', source: 'startup' }), '');
    assert.strictEqual(w.count(), 1);
    assert.strictEqual(w.run('bin/park.js', ['uninstall', tool]).status, 0);
    assert.match(w.plugin(tool, 'prompt', input), /Parked/);
  });
}

test('a "park install" whose files are gone does not silence the plugin', posix, (t) => {
  const w = world(t);
  fs.mkdirSync(path.join(w.top, '.codex'));
  fs.writeFileSync(path.join(w.top, '.codex', 'hooks.json'), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: "node '/gone/bin/park.js' hook codex prompt" }] }] } }));
  assert.match(w.plugin('codex', 'prompt', typed.codex), /Parked/);
});

test('/parking-note:park reaches only the plugin in Claude Code, so it always answers', posix, (t) => {
  const w = world(t);
  w.run('bin/park.js', ['install', 'claude']);
  assert.match(w.plugin('claude', 'prompt', { command_name: 'parking-note:park', command_args: 'a line' }), /Parked/);
});

test('Copilot: the long plugin command saves the exact words and names itself', (t) => {
  const w = world(t);
  const { reason } = JSON.parse(w.plugin('copilot', 'prompt', { prompt: COPILOT('/parking-note:park') }));
  assert.match(reason, /^Parked\. Type \/parking-note:park to see this/);
  assert.match(reason, /\n {4}it's a line$/);
});

test('OpenCode: the npm entry point has one plugin, which stands back for "park install opencode"', posix, async (t) => {
  const w = world(t);
  const probe = `import(process.argv[1]).then(async (m) => { const h = await m.ParkingNote({ directory: '.', client: {} }); console.log(Object.keys(m).join(), Object.keys(h).join()); process.exit(); })`;
  const ask = () => spawnSync(process.execPath, ['-e', probe, require('url').pathToFileURL(at(pkg.main)).href], { env: w.env, encoding: 'utf8' }).stdout.trim();
  assert.strictEqual(ask(), 'ParkingNote config,command.execute.before,tool.execute.before');
  w.run('bin/park.js', ['install', 'opencode']);
  assert.strictEqual(ask(), 'ParkingNote');
  // Set up by 0.1.0, which had no hold: this one does that part only.
  const f = path.join(w.env.HOME, '.config', 'opencode', 'plugins', 'parking-note.js');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace("'tool.execute.before': hold,", ''));
  assert.strictEqual(ask(), 'ParkingNote tool.execute.before');
});

test('"park install all" with no tools says what to do next', posix, (t) => {
  const r = world(t).run('bin/park.js', ['install', 'all']);
  assert.match(r.stdout, /Nothing was set up\. Start your coding tool once/);
});
