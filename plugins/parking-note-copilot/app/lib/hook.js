'use strict';
// park hook <tool> <event> [plugin]: JSON in on stdin, JSON out on stdout. Always exits 0.
// Prints nothing at all when there is nothing to say.
const path = require('path');
const MAX_SHOWN = 3;
const MAX_CHARS = 3000;
const STDIN_WAIT_MS = 2000;

const message = (text) => ({ systemMessage: text });
const deny = (text) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: text } });
const TOOLS = {
  claude: {
    start: message,
    refuse: deny,
    stop: (text) => ({ decision: 'block', reason: text, hookSpecificOutput: { hookEventName: 'UserPromptExpansion', suppressOriginalPrompt: true } }),
    words: (j) => (/^(?:parking-note:)?park$/.test(j.command_name) ? String(j.command_args || '') : null),
  },
  codex: { start: message, refuse: deny, stop: (text) => ({ decision: 'block', reason: text }), words: (j) => typed(j.prompt) },
  gemini: { start: message, refuse: (text) => ({ decision: 'deny', reason: text, systemMessage: text.split('. Do not')[0] }), stop: (text) => ({ decision: 'deny', reason: text }), words: (j) => typed(j.prompt) },
  cursor: { start: (text) => ({ user_message: text }), refuse: () => null, stop: (text) => ({ continue: false, user_message: text }), words: (j) => typed(j.prompt) },
  // Our own small plugin file reads this one.
  opencode: { start: (text) => ({ message: text }), refuse: (text) => ({ message: text }), stop: (text) => ({ message: text }), words: (j) => (typeof j.arguments === 'string' ? j.arguments : null) },
  // Copilot shows a start note only for a failing hook (exit code 2), which we never do.
  copilot: { start: () => null, refuse: (text) => ({ permissionDecision: 'deny', permissionDecisionReason: text }), stop: (text) => ({ decision: 'block', reason: text }), words: (j) => skillWords(j.prompt) },
};
const START = ['sessionstart', 'start'];
const HOLD = ['hold'];
const ACTIVITY = ['activity'];
const AWAY_MS = Number(process.env.PARKING_NOTE_AWAY_MS) || 30 * 60 * 1000;
const PROMPT = ['prompt', 'userpromptexpansion', 'userpromptsubmit', 'userpromptsubmitted', 'beforeagent', 'beforesubmitprompt'];

// "/park words" or "park: words" -> words. Anything else is not for us.
// "parking-note-save: words" is what our Gemini command file turns /park into.
function typed(prompt) {
  if (typeof prompt !== 'string') return null;
  const m = /^\s*(?:\/park(?=\s|$)|park:|(parking-note-save:))[^\S\n]?/.exec(prompt);
  if (!m) return null;
  // The Gemini file ends the words with its own mark, then says what to do if no hook ran.
  const end = m[1] ? prompt.lastIndexOf(`\n${require('./adapters').END}\n`) : -1;
  return prompt.slice(m[0].length, end < m[0].length ? undefined : end);
}

// Copilot wraps /park in the text of our skill file, with the words after "ARGUMENTS: ".
// Installed as a plugin, the command is called /parking-note:park.
const COPILOT_SKILL = /^\s*(?:The user explicitly invoked the "\/(?:parking-note:)?park" skill\.[^\n]*\s+)?<skill-context name="park"/;
function skillWords(prompt) {
  if (typeof prompt !== 'string') return null;
  const ours = COPILOT_SKILL.test(prompt) ? prompt.indexOf(require('./adapters').MARK) : -1;
  if (ours < 0) return typed(prompt);
  const at = prompt.indexOf('ARGUMENTS: ', ours);
  return at < 0 ? '' : prompt.slice(at + 'ARGUMENTS: '.length).replace(/\n<\/skill-context>\s*$/, '');
}

function projectDir(j) {
  const cwd = [j.cwd, Array.isArray(j.workspace_roots) ? j.workspace_roots[0] : null, process.cwd()]
    .find((d) => typeof d === 'string' && d);
  // The session may have moved into a subfolder; keep the folder it was opened in.
  const top = process.env.CLAUDE_PROJECT_DIR;
  if (top) {
    const rel = path.relative(top, cwd);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return top;
  }
  return cwd;
}

function answer(tool, event, input, via) {
  const t = Object.prototype.hasOwnProperty.call(TOOLS, tool) ? TOOLS[tool] : null;
  const ev = String(event || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!t || !input || typeof input !== 'object') return null;
  const mark = (o) => require('./seen').mark(input.session_id, o);
  // The AI wants to run a command. Say no only when a note is on hold.
  if (HOLD.includes(ev)) {
    const dirs = [projectDir(input), ...(typeof input.cwd === 'string' && input.cwd ? [input.cwd] : [])];
    const text = require('./hold').refusal(dirs, input.tool_name ?? input.toolName, input.tool_input ?? input.toolArgs);
    return text && t.refuse(text);
  }
  if (START.includes(ev)) {
    // Claude Code also calls this after /clear (a new session id: you are here) and
    // after it shortens a long chat, which can happen while you are away.
    mark({ onlyNew: input.source === 'compact' });
    if (input.source !== undefined && input.source !== 'startup' && input.source !== 'resume') return null;
    return notes(t, input);
  }
  // An ordinary message in a session that was left open: show the note once
  // if the person was away for a while. The message itself is never touched.
  if (ACTIVITY.includes(ev)) {
    let last = mark();
    if (last === null) return null;
    // Never seen: it was open before the first note was parked. Go by the newest note.
    if (last === 0) last = Math.max(0, ...require('./store').lookup(projectDir(input)).notes.map((x) => Date.parse(x.at) || 0));
    return Date.now() - last > AWAY_MS ? notes(t, input) : null;
  }
  if (PROMPT.includes(ev)) {
    const words = t.words(input);
    if (words === null) {
      // Codex does not always run its start hook, so an ordinary message in a session
      // we have not seen, or not for a while, shows the note. The message goes through.
      if (tool !== 'codex') return null;
      const last = mark();
      return last !== null && Date.now() - last > AWAY_MS ? notes(t, input) : null;
    }
    // The person typed our command, so always answer and never let it reach the model.
    try {
      const text = command(tool, words, projectDir(input), commandName(tool, input), sessionOf(tool, input), via === 'plugin' || require('./install').isSetUp(tool, 'hold'));
      mark(); // parked or read here, so the person is here
      return t.stop(text);
    } catch (e) {
      return t.stop(`NOT saved: ${e.message}`);
    }
  }
  return null;
}

function notes(t, input) {
  const r = require('./actions').show(projectDir(input), { mode: 'hook', limit: MAX_SHOWN, maxChars: MAX_CHARS });
  return r.count || r.trouble ? t.start(r.message) : null;
}

// What the person has to type here to reach us again.
function commandName(tool, j) {
  if (tool === 'codex' || /^\s*park:/.test(j.prompt)) return 'park:';
  const long = /^parking-note:park$/.test(j.command_name) || /^\s*The user explicitly invoked the "\/parking-note:park"/.test(j.prompt);
  return long ? '/parking-note:park' : '/park';
}

// A session is opened again from the folder it was started in, not from the project's top folder.
const sessionOf = (tool, input) => require('./back').sessionOf(tool, input, require('./store').real(process.env.CLAUDE_PROJECT_DIR || projectDir(input)));

function command(tool, words, cwd, typeThis, session, holds) {
  const actions = require('./actions');
  const w = words.trim();
  if (w === '') return actions.show(cwd, { mode: 'hook', maxChars: MAX_CHARS }).message;
  const back = require('./back');
  if (w === 'list') return back.board().message;
  if (back.words(w)) return back.tell(cwd, back.words(w).number).message;
  const clear = actions.doneWords(w);
  if (clear) return actions.done(cwd, clear.number).message;
  const any = /^\s*--anyway\s/.exec(words);
  const lit = /^\s*--\s(?=\s*(\S[^]*))/.exec(words);
  const cut = any || (lit && (lit[1].trim() === 'list' || actions.doneWords(lit[1].trim()) || back.words(lit[1].trim()) || require('./hold').words(lit[1]) !== null) ? lit : null);
  return actions.save(cwd, cut ? words.slice(cut[0].length) : words, { tool, anyway: !!any, mode: 'hook', typeThis, session, holds, literal: !!cut && !any }).message;
}

// Typed for us, but we could not read it. Without an answer the tool would send the line
// to the model, and the person would think it was saved.
const OUR_LINE = /"prompt"\s*:\s*"(?:\s|\\[nrt])*(?:\/park(?=[\s"\\]|$)|park:|parking-note-save:|(?:The user explicitly invoked the \\"\/(?:parking-note:)?park\\" skill\.[^\n<]*)?<skill-context name=\\"park\\")/;
function unread(tool, event, raw, input) {
  const ev = String(event).toLowerCase().replace(/[^a-z]/g, '');
  if (!PROMPT.includes(ev)) return null;
  const sure = tool === 'claude' || tool === 'opencode'; // called for our command only
  if (input && typeof input === 'object' && (tool !== 'claude' || typeof input.command_name === 'string')) return null;
  return sure || OUR_LINE.test(raw) ? TOOLS[tool].stop('NOT saved: park could not read what the tool sent. Please try again.') : null;
}

// Is this a tool calling, or a person parking "hook up the retry logic" without quotes?
function isCall(argv, atTerminal) {
  const [, tool, event] = argv;
  if (argv.length !== 3 && !(argv.length === 4 && argv[3] === 'plugin')) return false;
  // A tool this version does not know, still set up by another version: stay silent, save nothing.
  if (!Object.prototype.hasOwnProperty.call(TOOLS, tool)) return !atTerminal && event === 'session-start';
  const ev = event.toLowerCase().replace(/[^a-z]/g, '');
  return !atTerminal || [...START, ...ACTIVITY, ...HOLD, ...PROMPT].includes(ev);
}

function readInput(done) {
  const chunks = [];
  let finished = false;
  const end = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    process.stdin.destroy();
    done(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''));
  };
  const timer = setTimeout(end, STDIN_WAIT_MS);
  process.stdin.on('data', (c) => chunks.push(c)).on('end', end).on('error', end);
}

// Called by a plugin while "park install" also set this tool up: that one answers.
// Only Claude Code's /parking-note:park reaches the plugin alone.
function answeredElsewhere(tool, event, input) {
  if (tool === 'claude' && input && /^parking-note:/.test(input.command_name)) return false;
  return require('./install').isSetUp(tool, HOLD.includes(event) ? event : undefined);
}

function main(tool, event, via) {
  process.exitCode = 0;
  process.on('uncaughtException', () => {});
  process.stdout.on('error', () => {});
  readInput((raw) => {
    let out = null;
    let input = null;
    try { input = JSON.parse(raw); } catch { /* cut off or empty */ }
    if (via === 'plugin' && answeredElsewhere(tool, event, input)) return;
    try { out = answer(tool, event, input, via) || unread(tool, event, raw, input); } catch { /* never break the host tool */ }
    if (out) process.stdout.write(JSON.stringify(out) + '\n');
  });
}

module.exports = { main, answer, isCall };
