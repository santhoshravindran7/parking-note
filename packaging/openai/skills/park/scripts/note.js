#!/usr/bin/env node
'use strict';
// What the skill runs: save (the line comes on standard input), show, show all, clear.
// Uses the texts written for a model, which never tell it a way around a refusal.
const fs = require('fs');
const os = require('os');
const path = require('path');
const actions = require('./lib/actions');
const store = require('./lib/store');

const MAX_CHARS = 3000;

function run([what, ...rest], dir) {
  if (what === 'show' && rest[0] === 'all' && rest.length === 1) return actions.list({ maxNotes: 50, maxChars: 1000 });
  const root = store.projectOf(dir).root;
  const home = store.real(os.homedir());
  const own = store.real(path.join(__dirname, '../../..')); // the plugin's folder
  const within = (a, b) => `${a}${path.sep}`.startsWith(`${b}${path.sep}`);
  if (path.dirname(root) === root || within(home, root) || within(store.real(dir), own)) {
    return { ok: false, message: 'Nothing was done: this is not a project folder. Run it again from the project folder the person is working in. Ask them if you do not know it.' };
  }
  if (what === 'save' && !rest.length) return actions.save(dir, fs.readFileSync(0, 'utf8').replace(/\r?\n$/, ''), { tool: 'skill', mode: 'mcp', maxChars: MAX_CHARS });
  if (what === 'show' && !rest.length) return actions.show(dir, { mode: 'mcp', limit: 10, maxChars: MAX_CHARS });
  if (what === 'clear' && rest.length) return actions.clearByCode(dir, rest.length === 1 && rest[0] === 'all' ? null : rest, { maxChars: MAX_CHARS });
  return { ok: false, message: 'Nothing was done. Use: save (the line on standard input), show, show all, clear <marks>, or clear all.' };
}

let r;
try { r = run(process.argv.slice(2), process.cwd()); } catch (e) { r = { ok: false, message: `Nothing was done: ${e.message}` }; }
// The texts speak of the MCP server's tool, and of a park command that may not be installed here.
// Only our own words are changed: the first line of an answer to save, and refusals. Never the notes.
const text = r.ok === false
  ? r.message.replace(', or use the park command in their own terminal', '').replace('Call parking_note_show', 'Run show')
  : r.message.replace(/^(Parked\. [^\n]*), or run park in a terminal:/, '$1:');
process.stdout.write(`${text}\n`);
process.exitCode = r.ok === false ? 1 : 0;
