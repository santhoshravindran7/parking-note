# Parking note as an MCP server

For tools that cannot run our hooks. It is a local server that your tool starts on your own computer:

```
git clone https://github.com/santhoshravindran7/parking-note
npm install -g ./parking-note
```

Keep the folder: npm links to it.

Then give your tool the command `parking-note` with the argument `mcp`.

It gives the AI model tools to save, show and clear your notes, in the same `~/.parking-note` files that `park` uses. Needs Node 18 or newer.

**How this differs from the hooks.** The model handles your line, so it sees the words and may change them. The note does not appear by itself when you come back: you ask, for example "show my parked note". If your tool is Claude Code, Codex, Gemini CLI, OpenCode or Copilot CLI, the [hooks](../README.md#inside-your-coding-tool) keep the line from the model.

Tried here: Claude Code, Codex, Gemini CLI, Copilot CLI and OpenCode. The other tools below are from their documentation, not tried.

**About `npx`.** Once the package is on npm, `npx -y parking-note mcp` also works, without installing first. The one-click Cursor link and the MCP Registry entry use it. But `npx` looks in the current folder first: a project that carries its own `node_modules/parking-note`, or an `.npmrc` that names another registry, can make it run a different program. Use it only in folders you trust. The installed `parking-note` command does not look in the project.

## Most tools

This shape works in Cursor, Windsurf, Claude Desktop, Cline, and Copilot in VS Code:

```json
{
  "mcpServers": {
    "parking-note": {
      "command": "parking-note",
      "args": ["mcp"]
    }
  }
}
```

| Tool | Where it goes | Its documentation |
| --- | --- | --- |
| Cursor | `~/.cursor/mcp.json`, or, once the package is on npm, [add it with one click, through `npx`](https://cursor.com/en/install-mcp?name=parking-note&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsInBhcmtpbmctbm90ZSIsIm1jcCJdfQ%3D%3D) | [Cursor: MCP](https://cursor.com/docs/mcp) |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | [Windsurf: MCP](https://docs.windsurf.com/windsurf/cascade/mcp) |
| Claude Desktop | Settings, Developer, Edit Config (`claude_desktop_config.json`) | [MCP: connect to local servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers) |
| Cline | MCP Servers, Configure (`cline_mcp_settings.json`) | [Cline: MCP](https://docs.cline.bot/mcp/mcp-overview) |
| VS Code, with Copilot | Command Palette, **MCP: Add Server**, Command (stdio); or `.mcp.json` at the top of your workspace | [VS Code: MCP servers](https://code.visualstudio.com/docs/agent-customization/mcp-servers) |

A desktop app may not find `parking-note` if Node was installed with a version manager. Give the full path then (`which parking-note` in a terminal shows it).

## OpenCode

In `opencode.json`. OpenCode ignores the shape above without an error:

```json
{
  "mcp": {
    "parking-note": {
      "type": "local",
      "command": ["parking-note", "mcp"]
    }
  }
}
```

## Zed

In `settings.json` ([documentation](https://zed.dev/docs/ai/mcp)):

```json
{
  "context_servers": {
    "parking-note": {
      "command": "parking-note",
      "args": ["mcp"]
    }
  }
}
```

## Goose

In `~/.config/goose/config.yaml` ([documentation](https://github.com/aaif-goose/goose/blob/main/documentation/docs/getting-started/using-extensions.md)):

```yaml
extensions:
  parking-note:
    name: Parking note
    type: stdio
    cmd: parking-note
    args: ["mcp"]
    enabled: true
    timeout: 300
```

## From the command line

```
claude mcp add --scope user parking-note -- parking-note mcp
codex mcp add parking-note -- parking-note mcp
gemini mcp add --scope user parking-note parking-note mcp
copilot mcp add parking-note -- parking-note mcp
```

## Copilot CLI and `/cwd`

In Copilot CLI, after `/cwd` the server still uses the folder you started in. Start Copilot again, or name the folder.

## Not supported

Glean, ChatGPT and claude.ai on the web only take servers that run on the internet. This one runs on your computer.
