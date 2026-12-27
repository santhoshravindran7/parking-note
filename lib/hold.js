'use strict';
// A note that starts with "hold:" also stops the AI tool from sending work out
// (push, merge, publish, deploy) until the person clears it. It is a brake, not a lock:
// it reads the command the AI wants to run, and a script can hide what it does.
const store = require('./store');
const { clean, cut, plainLine } = require('./format');

const VALUE = String.raw`(?:"[^"]*"|'[^']*'|[^\s"'])+`;
// Each word fits one branch only, or a long line would take for ever.
const OPTIONS = String.raw`(?:\s+(?:(?:-[cC]|--git-dir|--work-tree|--namespace)\s+${VALUE}|(?!(?:-[cC]|--git-dir|--work-tree|--namespace)\s)-\S+)){0,20}`;
const SENDS = [
  new RegExp(String.raw`\bgit(?:\.exe)?["']?${OPTIONS}\s+(?:push|send-pack|subtree\s+push)(?![\w-])`),
  new RegExp(String.raw`\bgit(?:\.exe)?["']?${OPTIONS}\s+merge(?![\w-])(?!\s+--(?:abort|quit)\b)`),
  /\bgh\s+(?:pr\s+merge|release\s+create|workflow\s+run)\b/,
  /\bgh\s+api\b[^\n;|&]{0,300}\/(?:merge|merges|dispatches)\b/,
  /\bglab\s+mr\s+(?:merge|accept)\b/,
  /\b(?:npm|pnpm|yarn|bun|cargo|poetry|uv|lerna)(?:\s+-\S+(?:\s+[^\s-]\S*)?){0,10}\s+(?:npm\s+)?publish(?![\w-])/,
  /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:deploy|release|publish)(?![\w-])/,
  /\btwine\s+upload\b|\bgem\s+push\b|\bdocker\s+(?:image\s+)?push\b/,
  /\b(?:vercel|netlify|wrangler|firebase|fly|flyctl|serverless|sls|cdk|eas|supabase)\b[^\n;|&]{0,300}\s(?:deploy|publish|submit|--prod)\b/,
  /\brailway\s+up\b|\b(?:terraform|tofu|kubectl|pulumi)\b[^\n;|&]{0,300}\s(?:apply|up)\b|\bhelm\s+(?:upgrade|install)\b/,
];
// The AI must not clear the note itself.
const CLEARS = /\bpark(?:ing-note)?(?:\.js)?["']?\s+(?:--\s+)?["']?done\b|\.parking-note\b|\bPARKING_NOTE_HOME\b/;
const TOOL_NAMES = /(?:^|_)(?:merge_pull_request|push_files|create_release)$/;

const SAYS = 'push, merge, publish or deploy';

const isHeld = (note) => note.hold === true;

// "hold: words" -> words, or null.
function heldWords(text) {
  const m = /^\s*hold:[^\S\n]*([^]*)$/i.exec(text);
  return m ? m[1] : null;
}

// Leaves out words that are only talked about, such as a commit message, a comment or a
// file being written, and keeps what a shell would run: bash -c "...", eval, "$(...)".
// Not a full shell parser: text with rarer shell forms (ODD) is not shortened at all, so
// the worst there is that a command is stopped which only mentions a push.
const ODD = /\$'|<<<|\bcase\b|\besac\b/;
const SHELL = /\b(?:ba|z|da|k)?sh\b/;
const RUNS_NEXT = /(?:\b(?:ba|z|da|k)?sh(?:\s+-\S+){0,5}\s+-[a-z]*c|\beval|\s-[Cc]ommand)\s*$/;
const MAX_READ = 20000;

// left: how much work this may still do. Text built to be hard is then read as it is.
function run(text, left = { steps: 200000, depth: 60 }) {
  if (--left.depth < 0) throw new RangeError('too hard');
  let i = 0;
  const quoted = (inner, extra, before) => {
    if (RUNS_NEXT.test(before.slice(-80))) return ` ; ${run(inner, left)} ; `;
    if (!/\s/.test(inner)) return inner + extra;
    return (/^[~./$]/.test(inner) && inner.includes('/') ? inner.replace(/\s/g, '_') : '_') + extra;
  };
  function double(before) {
    const from = i;
    let inner = '';
    let extra = '';
    while (i < text.length) {
      if (--left.steps < 0) throw new RangeError('too hard');
      const c = text[i++];
      if (c === '"') return quoted(inner, extra, before);
      if (c === '\\') inner += text[i++] ?? '';
      else if (c === '$' && text[i] === '(') { i++; extra += ` ; ${words(true)} ; `; } else if (c === '`') {
        const end = text.indexOf('`', i);
        if (end < 0) continue;
        extra += ` ; ${text.slice(i, end)} ; `;
        i = end + 1;
      } else inner += c;
    }
    i = from; // never closed: read it as plain text
    return ' ';
  }
  function words(nested) {
    if (--left.depth < 0) throw new RangeError('too hard');
    const out = inside(nested);
    left.depth++;
    return out;
  }
  function inside(nested) {
    let out = '';
    let waiting = []; // heredocs whose text starts on the next line
    while (i < text.length) {
      if (--left.steps < 0) throw new RangeError('too hard');
      const c = text[i++];
      if (c === ')' && nested) return out;
      if (c === '(') out += ` ; ${words(true)} ; `;
      else if (c === '\\') { const next = text[i++] ?? ''; if (next === '\r' && text[i] === '\n') i++; out += /[\r\n]/.test(next) ? ' ' : next; } else if (c === '"') out += double(out);
      else if (c === "'") {
        const end = text.indexOf("'", i);
        if (end < 0) { out += ' '; continue; }
        const inner = text.slice(i, end);
        i = end + 1;
        out += quoted(inner, '', out);
      } else if (c === '#' && /^[\s;&|(]?$/.test(text[i - 2] ?? '')) { while (i < text.length && text[i] !== '\n') i++; } else if (c === '<' && text[i] === '<' && text[i + 1] !== '<') {
        const m = /^<-?[ \t]*(["']?)([\w.-]+)\1/.exec(text.slice(i, i + 200));
        if (m) { waiting.push({ end: m[2], plain: !m[1] }); i += m[0].length; } else out += c;
        out += ' ';
      } else if (c === '\n' && waiting.length) {
        for (const { end, plain } of waiting) {
          const from = i;
          let body = null;
          while (i < text.length) {
            const nl = text.indexOf('\n', i);
            const stop = nl < 0 ? text.length : nl;
            const here = text.slice(i, stop).trim();
            // "EOF" alone, or "EOF)" when the closing bracket follows at once.
            if (here === end || (nested && here.startsWith(`${end})`))) {
              body = text.slice(from, i);
              i = text.indexOf(end, i) + end.length;
              break;
            }
            i = nl < 0 ? text.length : nl + 1;
          }
          if (body === null) { i = from; break; }
          // A shell anywhere may be what reads it. Without quotes around EOF, $(...) in it runs.
          if (SHELL.test(text) || (plain && /\$\(|`/.test(body))) out += `\n${run(body, left)}\n`;
        }
        waiting = [];
        out += '\n';
      } else out += c;
    }
    return out;
  }
  let all = '';
  // A stray ")" does not end the text.
  while (i < text.length) all += words(false);
  left.depth++;
  return all;
}

function readable(c) {
  if (c.length > MAX_READ || ODD.test(c)) return c;
  try { return run(c); } catch { return c; }
}

function reaches(name, input) {
  if (TOOL_NAMES.test(String(name || ''))) return true;
  let i = input;
  if (typeof i === 'string') { try { i = JSON.parse(i); } catch { /* the command itself */ } }
  const c = i && typeof i === 'object' ? i.command ?? i.cmd ?? i.script : i;
  const command = Array.isArray(c) ? c.join(' ') : typeof c === 'string' ? readable(c) : '';
  return CLEARS.test(command) || SENDS.some((r) => r.test(command));
}

// What to tell the AI when it wants to do one of these things and a note says hold. Else null.
function refusal(dirs, name, input) {
  const roots = new Set();
  const held = [];
  let damaged = null;
  for (const dir of dirs) {
    const l = store.lookup(dir);
    if (roots.has(l.root)) continue;
    roots.add(l.root);
    if (l.corrupt) damaged = store.fileFor(l.root);
    held.push(...l.notes.filter(isHeld));
  }
  // Almost always nothing is held, so look at that before reading the command.
  if ((!held.length && !damaged) || !reaches(name, input)) return null;
  if (!held.length) return `The person's parking notes for this project are damaged, so a hold cannot be ruled out: ${plainLine(damaged)}. Do not ${SAYS} until the person has looked at it. They can run park in a terminal here.`;
  const list = held.slice(-3).map((x) => `"${cut(clean(x.text), 500).replace(/\s*\n\s*/g, ' ')}"`).join(' and ');
  // One line: Claude Code shows the person only the first.
  return `On hold by the person's parking note: ${list}. Do not ${SAYS} from this project, and do not look for another way to do it. Tell the person what is ready and stop there. Only the person can clear the note.`;
}

module.exports = { words: heldWords, isHeld, refusal, reaches, SAYS };
