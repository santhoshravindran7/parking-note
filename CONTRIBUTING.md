# Contributing

Bug reports and small fixes are welcome. For a new feature, please open an issue first: the tool stays small on purpose.

## Setup

You need Node 18 or newer and git. There is nothing to install.

```
node --test                    run the tests
node bin/park.js 'a line'      run it from the repository
node scripts/sync.js           copy the code into the plugin folders
```

Set `PARKING_NOTE_HOME` to a scratch folder while you try things, so that your own notes stay out of it.

## Rules

- No dependencies.
- The line is saved word for word, or the person is told it was not saved. Never anything in between.
- A hook never breaks the tool it runs in: it always exits 0, and says nothing when there is nothing to say.
- `park` never runs a program that a project's git settings name, and never makes git fetch anything.
- Settings files that belong to a tool are merged, never replaced.
- Every fix comes with a test. Say in the pull request which tool and version you tried by hand.

## Where things are

| Path | What |
| --- | --- |
| `bin/`, `lib/` | The code. Change it here |
| `lib/adapters.js` | What each tool gets |
| `opencode.mjs` | npm entry point, for OpenCode. Written by `scripts/sync.js` |
| `gemini-extension.json`, `hooks/hooks.json`, `commands/park.toml` | The Gemini CLI extension. Gemini wants these at the top of the repository |
| `plugins/parking-note/` | The hook plugin for Claude Code, Codex and Copilot CLI. `app/` is a copy, written by `scripts/sync.js` |
| `plugins/parking-note-copilot/` | The hook plugin again, laid out as Agent Plugins 1.0.0, which Copilot's directory asks for. Only `plugin.json` and `README.md` are written by hand; `scripts/sync.js` writes the rest. The Copilot files in `plugins/parking-note/` stay for people who installed that folder directly |
| `packaging/openai/` | What goes to OpenAI's plugin directory: one skill, no hooks. `node scripts/zip-openai.js` adds the code it runs and writes the ZIP to `dist/` |
| `plugins/parking-note-mcp/` | The MCP plugin for Claude Code, Codex, Copilot CLI and Cursor. `app/` is a copy too. Codex and Cursor have their own `mcp.*.json`, because Codex does not fill in the plugin's path and Cursor was not tried |
| `.claude-plugin/`, `.agents/plugins/`, `.cursor-plugin/`, `.github/plugin/` | Marketplace lists, for Claude Code, Codex, Cursor and Copilot CLI |
| `server.json` | The MCP Registry entry |

Claude Code, Codex and Gemini CLI all look for a file called `hooks/hooks.json`, each in its own format. That is why the one at the top is for Gemini only, and why the plugin folder has `hooks/claude.json`, `hooks/codex.json` and `hooks/copilot.json` and no `hooks/hooks.json`.

## Releasing

`npm version patch` sets the version in every manifest. Then add it to `CHANGELOG.md` and push the tag. What has to be set up once is written at the top of `.github/workflows/release.yml`.
