'use strict';
// One source, several shapes. Tools copy only a plugin's own folder when they install it,
// so every plugin must hold their own copy of bin/ and lib/. This writes those copies,
// the /park command files, opencode.mjs, and the version from package.json everywhere.
//   node scripts/sync.js           write
//   node scripts/sync.js --check   list what is out of date, write nothing, exit 1
const fs = require('fs');
const path = require('path');
const adapters = require('../lib/adapters');

const ROOT = path.join(__dirname, '..');
const PLUGIN = 'plugins/parking-note';
const MCP = 'plugins/parking-note-mcp';
// Copilot's directory wants fixed places (Agent Plugins 1.0.0). A skills/ folder in PLUGIN would
// also be read by Claude Code and Codex, so Copilot has a folder of its own.
const COPILOT = 'plugins/parking-note-copilot';
const APPS = [PLUGIN, MCP, COPILOT].map((p) => `${p}/app`); // not bin/ at the top: Claude Code puts that on the PATH, and claude.ai refuses it
const at = (f) => path.join(ROOT, f);
const read = (f) => { try { return fs.readFileSync(at(f), 'utf8'); } catch { return null; } };
const { version } = JSON.parse(read('package.json'));

const VERSIONED = [
  'server.json', 'gemini-extension.json',
  ...['.claude-plugin', '.codex-plugin', '.plugin'].map((d) => `${PLUGIN}/${d}/plugin.json`),
  ...['.claude-plugin', '.codex-plugin', '.cursor-plugin'].map((d) => `${MCP}/${d}/plugin.json`),
  `${COPILOT}/plugin.json`, 'packaging/openai/plugin.json',
];

function wanted() {
  const out = new Map();
  const lib = fs.readdirSync(at('lib')).map((f) => `lib/${f}`);
  for (const app of APPS) {
    for (const f of ['bin/park.js', ...lib]) out.set(`${app}/${f}`, read(f));
    // park --version reads this one.
    out.set(`${app}/package.json`, `${JSON.stringify({ name: 'parking-note', version, private: true }, null, 2)}\n`);
  }
  for (const p of [PLUGIN, MCP, COPILOT]) out.set(`${p}/LICENSE`, read('LICENSE'));
  const own = (tool) => adapters.get(tool, { env: {}, home: '/', script: '', node: '' }).files.find((f) => f.content !== undefined).content;
  out.set(`${PLUGIN}/commands/park.md`, own('claude'));
  out.set(`${PLUGIN}/copilot/skills/park/SKILL.md`, own('copilot'));
  out.set(`${COPILOT}/skills/park/SKILL.md`, own('copilot'));
  out.set(`${COPILOT}/com.github.copilot/hooks/hooks.json`, read(`${PLUGIN}/hooks/copilot.json`));
  out.set('commands/park.toml', own('gemini'));
  out.set('opencode.mjs', adapters.openCodePackage());
  for (const f of VERSIONED) {
    const j = JSON.parse(read(f));
    j.version = version;
    for (const p of j.packages || []) p.version = version;
    out.set(f, `${JSON.stringify(j, null, 2)}\n`);
  }
  return out;
}

const files = wanted();
const stale = [...files].filter(([f, text]) => read(f) !== text).map(([f]) => f);
const extra = APPS.flatMap((app) => [`${app}/bin`, `${app}/lib`]).flatMap((d) => (fs.existsSync(at(d)) ? fs.readdirSync(at(d)) : [])
  .map((f) => `${d}/${f}`)).filter((f) => !files.has(f));

if (process.argv.includes('--check')) {
  for (const f of [...stale, ...extra]) console.log(f);
  process.exitCode = stale.length + extra.length ? 1 : 0;
} else {
  for (const f of stale) {
    fs.mkdirSync(path.dirname(at(f)), { recursive: true });
    fs.writeFileSync(at(f), files.get(f));
    console.log(`wrote ${f}`);
  }
  for (const f of extra) { fs.unlinkSync(at(f)); console.log(`removed ${f}`); }
}
