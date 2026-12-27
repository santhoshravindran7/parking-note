'use strict';
const fs = require('fs');
const actions = require('./actions');

const HELP = `park: leave one line for yourself, see it when you come back

  park 'next: fix the retry test'   save a note for this project, word for word
  park -                            type the line after this, so the shell cannot change it
                                    (finish with Enter, then Ctrl-D; on Windows Ctrl-Z, Enter)
  park                              show open notes and what changed since
  park done [number]                clear all notes here, or just one

  park list                         show notes in all projects, numbered, newest first
  park back [number]                open the AI session a note was left in
  park 'hold: not before Ana says'  a note that also stops your AI tools from pushing,
                                    merging, publishing or deploying until you clear it

  park install <tool>    tools: claude, codex, cursor, gemini, copilot, opencode, all
  park uninstall <tool>
                         add --dry-run to see the exact change without writing

  park mcp               start the local MCP server, for a coding tool to run

  park -- done           save a note that is also a command word, or starts with hold:
  park --anyway '...'    save a line that looks like it holds a password

Notes are plain text in ~/.parking-note on this computer. Do not park passwords.`;

function main(argv) {
  const say = (r) => { if (!r.quiet) (r.ok === false ? process.stderr : process.stdout).write(`${r.message}\n`); return r.ok === false ? 1 : 0; };
  try { return run(argv, say); } catch (e) {
    process.stderr.write(`park: ${e.message}\n`);
    return 1;
  }
}

// "park -": the words come from standard input. Only the last line ending is dropped.
const typed = (words) => (words.length === 1 && words[0] === '-' ? fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '') : words.join(' '));

function run(argv, say) {
  const [first, ...rest] = argv;
  const cwd = process.cwd();
  if (first === undefined) return say(actions.show(cwd));
  if (argv.length === 1) {
    if (['-h', '--help', 'help'].includes(first)) return say({ message: HELP });
    if (['-v', '--version'].includes(first)) return say({ message: require('../package.json').version });
    if (first === 'list') return say(require('./back').board());
    if (first === 'mcp') return require('./mcp').main();
  }
  const back = first === 'back' && require('./back').words(argv.join(' '));
  if (back) return say(require('./back').open(cwd, back.number));
  const clear = first === 'done' && actions.doneWords(argv.join(' '));
  if (clear) return say(actions.done(cwd, clear.number));
  if (first === 'install' || first === 'uninstall') {
    const names = rest.filter((a) => a !== '--dry-run');
    // "park install the new driver" is a note; "park install claud" is a typo.
    if (names.length <= 1) return require('./install').main(first, names[0], rest.length !== names.length, say);
  }
  if (first === '--anyway') return say(actions.save(cwd, typed(rest), { tool: 'terminal', anyway: true }));
  return say(actions.save(cwd, first === '--' ? rest.join(' ') : typed(argv), { tool: 'terminal', literal: first === '--' }));
}

module.exports = { main };
