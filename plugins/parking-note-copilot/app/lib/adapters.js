'use strict';
// Where each tool keeps its settings and exactly what we put there.
const path = require('path');

const MARK = 'parking-note:managed-file';
const FALLBACK = 'The parking note hook did not run, so nothing was saved. Tell the user exactly that in one sentence, and that they can type this in a terminal instead: park \'their line\'. Do nothing else.';
// Ends the person's words in the Gemini command file. The hook cuts at the last one.
const END = '[parking-note: end of the line]';

// One command line for tools that only take a string. Holds our own path, never user text.
function commandLine(ctx, tool, event) {
  const win = (ctx.platform || process.platform) === 'win32';
  const q = win ? `"${ctx.script}"` : `'${ctx.script.replace(/'/g, `'\\''`)}'`;
  return `node ${q} hook ${tool} ${event}`;
}

const make = {
  claude(ctx) {
    const dir = ctx.env.CLAUDE_CONFIG_DIR || path.join(ctx.home, '.claude');
    const h = (event) => ({ type: 'command', command: 'node', args: [ctx.script, 'hook', 'claude', event], timeout: 10 });
    return {
      title: 'Claude Code', dir,
      files: [
        { file: path.join(dir, 'settings.json'), entries: {
          SessionStart: { hooks: [h('session-start')] },
          UserPromptExpansion: { matcher: 'park', hooks: [h('prompt')] },
          UserPromptSubmit: { hooks: [h('activity')] },
          PreToolUse: { matcher: 'Bash|PowerShell|mcp__.*', hooks: [h('hold')] },
        } },
        { file: path.join(dir, 'commands', 'park.md'), content: `---\ndescription: Leave yourself one line, word for word. Alone, shows your notes. "done" clears them.\nargument-hint: your line | done | list\ndisable-model-invocation: true\n---\n<!-- ${MARK} -->\n${FALLBACK}\n` },
      ],
      after: ['Start a new session, then type: /park your line'],
    };
  },
  codex(ctx) {
    const dir = ctx.env.CODEX_HOME || path.join(ctx.home, '.codex');
    const h = (event) => ({ type: 'command', command: commandLine(ctx, 'codex', event), timeout: 10 });
    return {
      title: 'Codex', dir,
      files: [{ file: path.join(dir, 'hooks.json'), entries: {
        SessionStart: { matcher: 'startup|resume', hooks: [h('session-start')] },
        UserPromptSubmit: { hooks: [h('prompt')] },
        PreToolUse: { matcher: 'Bash|mcp__.*', hooks: [h('hold')] },
      } }],
      after: ['Codex asks you to review new hooks when it starts. Until you trust them, "park:" lines go to the model and are not saved.', 'Then type: park: your line   (Codex refuses /park). Notes show after your first message.'],
      gone: 'From now on a line that starts with "park:" goes to the model as an ordinary message.',
    };
  },
  cursor(ctx) {
    return {
      title: 'Cursor', dir: path.join(ctx.home, '.cursor'), files: [],
      unsupported: 'not supported yet, nothing written. Use park in its terminal',
    };
  },
  gemini(ctx) {
    const dir = path.join(ctx.home, '.gemini');
    const h = (event) => ({ name: 'parking-note', type: 'command', command: commandLine(ctx, 'gemini', event), timeout: 10000 });
    return {
      title: 'Gemini CLI', dir,
      files: [
        { file: path.join(dir, 'settings.json'), entries: {
          SessionStart: { matcher: '*', hooks: [h('session-start')] },
          BeforeAgent: { hooks: [h('prompt')] },
          BeforeTool: { matcher: 'run_shell_command|mcp_.*', hooks: [h('hold')] },
        } },
        { file: path.join(dir, 'commands', 'park.toml'), content: `# ${MARK}\ndescription = "Leave yourself one line, word for word"\nprompt = ${JSON.stringify(`parking-note-save: {{args}}\n${END}\n${FALLBACK}`)}\n` },
      ],
      after: ['Start a new session, then type: /park your line', 'In a folder you told Gemini not to trust, hooks do not run: the line goes to the model and is not saved.'],
      gone: 'From now on /park goes to the model as an ordinary message.',
    };
  },
  copilot(ctx) {
    const dir = ctx.env.COPILOT_HOME || path.join(ctx.home, '.copilot');
    return {
      title: 'GitHub Copilot CLI', dir,
      files: [
        { file: path.join(dir, 'hooks', 'parking-note.json'), base: { version: 1 }, entries: {
          userPromptSubmitted: { type: 'command', command: commandLine(ctx, 'copilot', 'prompt') },
          // Copilot refuses every command when this one fails, so it must not fail, even when park.js is gone.
          preToolUse: { type: 'command', bash: `${commandLine(ctx, 'copilot', 'hold')} || true` },
        } },
        { file: path.join(dir, 'skills', 'park', 'SKILL.md'), content: `---\nname: park\ndescription: Leave yourself one line, word for word\ndisable-model-invocation: true\n---\n<!-- ${MARK} -->\n${FALLBACK}\n` },
      ],
      after: ['Type: /park your line. Copilot does NOT show the note when you come back: type /park to see it.'],
    };
  },
  opencode(ctx) {
    const dir = ctx.env.OPENCODE_CONFIG_DIR || path.join(ctx.env.XDG_CONFIG_HOME || path.join(ctx.home, '.config'), 'opencode');
    return {
      title: 'OpenCode', dir,
      files: [{ file: path.join(dir, 'plugins', 'parking-note.js'), content: openCodePlugin(ctx) }],
      after: ['Start OpenCode again, then type: /park your line'],
      gone: 'Start OpenCode again. From then on /park goes to the model as an ordinary message.',
    };
  },
};

// The file that "park install opencode" writes, with fixed paths.
function openCodePlugin(ctx) {
  return `// ${MARK}
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
const NODE = ${JSON.stringify(ctx.node || process.execPath)};
const SCRIPT = ${JSON.stringify(ctx.script)};
${openCodeBody('')}`;
}

// The same plugin as the npm package's entry point, for "plugin": ["parking-note"].
function openCodePackage() {
  return `// ${MARK}. Written by scripts/sync.js from lib/adapters.js.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const NODE = 'node';
const SCRIPT = fileURLToPath(new URL('./bin/park.js', import.meta.url));
// "park install opencode" was used too: that copy does the work, or notes would show twice.
// An older copy has no hold, so then this one still does that part.
const elsewhere = (event) => { try { return createRequire(import.meta.url)('./lib/install.js').isSetUp('opencode', event); } catch { return false; } };
${openCodeBody('  const quiet = elsewhere();\n  if (quiet && elsewhere(\'hold\')) return {};\n', true)}`;
}

function openCodeBody(guard, maybeQuiet) {
  return `function park(event, input) {
  return new Promise((resolve) => {
    let out = '';
    const p = spawn(existsSync(NODE) || process.platform === 'win32' ? NODE : 'node', [SCRIPT, 'hook', 'opencode', event${maybeQuiet ? ", 'plugin'" : ''}], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 10000, windowsHide: true });
    p.on('error', () => resolve(null));
    p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    p.on('close', () => { try { resolve(JSON.parse(out).message); } catch { resolve(null); } });
    p.stdin.end(JSON.stringify(input));
  });
}
export const ParkingNote = async ({ client, directory }) => {
${guard}  const toast = async (message) => {
    try { await client.tui.showToast({ body: { title: 'Parking note', message, variant: 'info', duration: 15000 } }); } catch {}
  };
  const hold = async (input, output) => {
    if (input.tool !== 'bash' && !/_(?:merge_pull_request|push_files|create_release)$/.test(input.tool)) return;
    const no = await park('hold', { cwd: directory, tool_name: input.tool, tool_input: output.args });
    if (!no) return;
    await toast(no.split('. Do not')[0]);
    throw new Error(no);
  };
${maybeQuiet ? "  if (quiet) return { 'tool.execute.before': hold };\n" : ''}  // A pop-up sent before the screen is ready is lost, so wait a little.
  setTimeout(async () => {
    const text = await park('session-start', { cwd: directory });
    if (text) await toast(text);
  }, 2500);
  return {
    config: async (c) => { (c.command ??= {}).park = { template: '$ARGUMENTS', description: 'Leave yourself one line, word for word' }; },
    'command.execute.before': async (input) => {
      if (input.command !== 'park') return;
      await toast((await park('prompt', { cwd: directory, session_id: input.sessionID, arguments: input.arguments })) || 'NOT saved: park did not answer');
      throw new Error('Parking note: stopped on purpose, so that no model is called');
    },
    'tool.execute.before': hold,
  };
};
`;
}

module.exports = { MARK, END, openCodePackage, names: Object.keys(make), get: (tool, ctx) => make[tool](ctx) };
