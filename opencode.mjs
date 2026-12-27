// parking-note:managed-file. Written by scripts/sync.js from lib/adapters.js.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const NODE = 'node';
const SCRIPT = fileURLToPath(new URL('./bin/park.js', import.meta.url));
// "park install opencode" was used too: that copy does the work, or notes would show twice.
// An older copy has no hold, so then this one still does that part.
const elsewhere = (event) => { try { return createRequire(import.meta.url)('./lib/install.js').isSetUp('opencode', event); } catch { return false; } };
function park(event, input) {
  return new Promise((resolve) => {
    let out = '';
    const p = spawn(existsSync(NODE) || process.platform === 'win32' ? NODE : 'node', [SCRIPT, 'hook', 'opencode', event, 'plugin'], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 10000, windowsHide: true });
    p.on('error', () => resolve(null));
    p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    p.on('close', () => { try { resolve(JSON.parse(out).message); } catch { resolve(null); } });
    p.stdin.end(JSON.stringify(input));
  });
}
export const ParkingNote = async ({ client, directory }) => {
  const quiet = elsewhere();
  if (quiet && elsewhere('hold')) return {};
  const toast = async (message) => {
    try { await client.tui.showToast({ body: { title: 'Parking note', message, variant: 'info', duration: 15000 } }); } catch {}
  };
  const hold = async (input, output) => {
    if (input.tool !== 'bash' && !/_(?:merge_pull_request|push_files|create_release)$/.test(input.tool)) return;
    const no = await park('hold', { cwd: directory, tool_name: input.tool, tool_input: output.args });
    if (!no) return;
    await toast(no.split('. Do not')[0]);
    throw new Error(no);
  };
  if (quiet) return { 'tool.execute.before': hold };
  // A pop-up sent before the screen is ready is lost, so wait a little.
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
