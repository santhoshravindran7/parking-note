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
const COPILOT_PLUGIN = 'plugins/parking-note-copilot';
const OPENAI = 'packaging/openai';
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
  'copilot, own folder': [`${COPILOT_PLUGIN}/com.github.copilot/hooks/hooks.json`, COPILOT_PLUGIN],
  gemini: ['hooks/hooks.json', '.'],
};

test('each hook file calls its own tool, as a plugin, through a file that is there', () => {
  for (const [key, [f, dir]] of Object.entries(hookFiles)) {
    const [tool] = key.split(',');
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
  for (const f of ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'docs/mcp.md', `${HOOKS}/README.md`, `${MCP}/README.md`, `${COPILOT_PLUGIN}/README.md`, `${OPENAI}/README.md`]) {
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

const tree = (dir) => fs.readdirSync(at(dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const AGENT_PLUGIN = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const AGENT_FIELDS = ['$schema', 'name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'extensions'];

test('Copilot and OpenAI: the manifest follows Agent Plugins 1.0.0 and carries the version', () => {
  for (const dir of [COPILOT_PLUGIN, OPENAI]) {
    const m = json(`${dir}/plugin.json`);
    assert.strictEqual(m.$schema, AGENT_PLUGIN);
    assert.deepStrictEqual(Object.keys(m).filter((k) => !AGENT_FIELDS.includes(k)), []);
    assert.deepStrictEqual([m.name, m.version, m.homepage, m.license], ['parking-note', pkg.version, pkg.homepage, 'MIT']);
    assert.deepStrictEqual(Object.keys(m.author).filter((k) => !['name', 'url'].includes(k)), []);
    assert.ok(m.description.length <= 500 && m.keywords.length <= 10 && m.keywords.every((k) => /^[a-z0-9-]{1,30}$/.test(k)));
    for (const s of fs.readdirSync(at(`${dir}/skills`))) assert.match(text(`${dir}/skills/${s}/SKILL.md`), new RegExp(`^---\\nname: ${s}\\ndescription: .{1,1024}\\n`));
  }
});

test('Copilot: its marketplace gives the same plugin name from the new folder, and the old folder still works', () => {
  const list = json('.github/plugin/marketplace.json');
  // Copilot reads this list before the Claude one. The same names keep installed plugins updating.
  assert.strictEqual(list.name, json('.claude-plugin/marketplace.json').name);
  assert.deepStrictEqual(list.plugins.map((p) => [p.name, p.source]), [['parking-note', `./${COPILOT_PLUGIN}`], ['parking-note-mcp', `./${MCP}`]]);
  assert.strictEqual(json(`${HOOKS}/.plugin/plugin.json`).name, 'parking-note');
  assert.deepStrictEqual(json(`${COPILOT_PLUGIN}/com.github.copilot/hooks/hooks.json`), json(`${HOOKS}/hooks/copilot.json`));
  // Places that Claude Code and Codex would read, and an MCP server nobody asked for.
  assert.deepStrictEqual(fs.readdirSync(at(COPILOT_PLUGIN)).sort(), ['LICENSE', 'README.md', 'app', 'com.github.copilot', 'plugin.json', 'skills']);
});

test('Copilot: the hold lets commands through when the hook itself fails', posix, () => {
  const [{ bash, command }] = json(`${COPILOT_PLUGIN}/com.github.copilot/hooks/hooks.json`).hooks.preToolUse;
  assert.strictEqual(command, undefined);
  const r = spawnSync('bash', ['-c', bash], { env: { ...process.env, PLUGIN_ROOT: '/gone' }, input: '{}', encoding: 'utf8' });
  assert.deepStrictEqual([r.status, r.stdout], [0, '']);
});

test('Copilot: the new folder saves without a model, and holds', posix, (t) => {
  const w = world(t);
  const hook = (event, input) => w.run(`${COPILOT_PLUGIN}/app/bin/park.js`, ['hook', 'copilot', event, 'plugin'], input).stdout;
  const held = JSON.parse(hook('prompt', { prompt: COPILOT('/parking-note:park').replace("it's a line", 'hold: wait') }));
  assert.strictEqual(held.decision, 'block');
  assert.match(held.reason, /On hold/);
  assert.strictEqual(JSON.parse(hook('hold', { toolName: 'bash', toolArgs: JSON.stringify({ command: 'git push' }) })).permissionDecision, 'deny');
  assert.strictEqual(hook('hold', { toolName: 'bash', toolArgs: JSON.stringify({ command: 'git status' }) }), '');
});

test('each plugin folder stays inside the limits of the directories', () => {
  for (const dir of [HOOKS, MCP, COPILOT_PLUGIN]) {
    const files = tree(dir);
    assert.ok(files.length <= 512, dir);
    for (const f of files) assert.ok(fs.lstatSync(at(f)).isFile() && (/\.png$/.test(f) || fs.statSync(at(f)).size < 256 * 1024), f);
    const words = text(`${dir}/README.md`).replace(/```[^]*?```/g, '').split(/\s+/).filter((x) => /\w/.test(x));
    assert.ok(words.length >= 40, dir);
    assert.ok(files.includes(`${dir}/LICENSE`), dir);
  }
});

test('OpenAI: the listing is honest and short enough, and the ZIP has no hooks or MCP server', () => {
  const o = json(`${OPENAI}/plugin.json`).extensions['com.openai'];
  assert.strictEqual(o.requires_local_executor, true);
  assert.ok(o.interface.displayName.length <= 30 && o.interface.shortDescription.length <= 30 && o.interface.longDescription.length <= 4000);
  assert.match(o.interface.longDescription, /The model handles your line/);
  assert.match(o.interface.longDescription, /This version does none of those three/);
  const page = path.basename(new URL(o.interface.privacyPolicyURL).pathname);
  assert.ok(fs.existsSync(at(`docs/${page}`)));
  const files = require('../scripts/zip-openai.js').contents();
  for (const f of ['plugin.json', 'README.md', 'LICENSE', o.interface.logo.slice(2), 'skills/park/SKILL.md', 'skills/park/scripts/note.js']) assert.ok(files.has(f), f);
  assert.deepStrictEqual([...files.keys()].filter((f) => /hook|mcp|install|\.app\.json/.test(f)), []);
});

test('OpenAI: the skill in the ZIP saves, shows and clears, and refuses a password', (t) => {
  const w = world(t);
  const { contents, zip } = require('../scripts/zip-openai.js');
  const files = contents();
  // Read the ZIP back the way an unpacker does, from its index at the end.
  const z = zip(files);
  const end = z.length - 22;
  let at2 = z.readUInt32LE(end + 16);
  const top = path.join(w.top, 'plugin');
  for (let i = 0; i < z.readUInt16LE(end + 10); i++) {
    const [size, full, len, from] = [z.readUInt32LE(at2 + 20), z.readUInt32LE(at2 + 24), z.readUInt16LE(at2 + 28), z.readUInt32LE(at2 + 42)];
    const name = z.toString('utf8', at2 + 46, at2 + 46 + len);
    const data = require('zlib').inflateRawSync(z.subarray(from + 30 + len, from + 30 + len + size));
    assert.ok(data.length === full && data.equals(files.get(name)), name);
    fs.mkdirSync(path.dirname(path.join(top, name)), { recursive: true });
    fs.writeFileSync(path.join(top, name), data);
    at2 += 46 + len;
  }
  assert.strictEqual(at2, end);
  const project = path.join(w.top, 'project');
  fs.mkdirSync(project);
  const note = (args, input, cwd = project) => spawnSync(process.execPath, [path.join(top, 'skills/park/scripts/note.js'), ...args], { cwd, env: w.env, encoding: 'utf8', input });
  // Our wording is adapted for this version; the person's words never are.
  const tricky = 'rename parking_note_show, or use the park command in their own terminal today';
  note(['save'], tricky);
  assert.ok(note(['show']).stdout.includes(tricky));
  note(['clear', 'all']);
  const line = 'it\'s "my"  $HOME `line`';
  assert.match(note(['save'], `${line}\n`).stdout, /^Parked\. It does not come back by itself: ask for your parking notes:\n/);
  const shown = note(['show']).stdout;
  assert.ok(shown.includes(line), shown);
  const secret = note(['save'], `ghp_${'a1B2'.repeat(9)}`);
  assert.strictEqual(secret.status, 1);
  assert.doesNotMatch(secret.stdout, /anyway|terminal/);
  assert.match(note(['save'], 'x', w.top).stdout, /not a project folder/);
  assert.match(note(['save'], 'x', path.join(top, 'skills')).stdout, /not a project folder/);
  assert.strictEqual(w.count(), 1);
  assert.match(note(['clear', /1-[0-9a-f]{6}/.exec(shown)[0]]).stdout, /Cleared 1 note/);
  assert.strictEqual(w.count(), 0);
});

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
