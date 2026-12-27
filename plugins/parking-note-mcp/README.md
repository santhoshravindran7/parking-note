# Parking note, MCP plugin

A small local MCP server with tools to save, show and clear your one-line notes. It runs on your computer from the copy of the code in this plugin, and needs Node 18 or newer. In Cursor it starts the installed command instead, so run `npm install -g parking-note` there first.

This is not the same as the hook plugin (`parking-note`). Here the AI model handles your line, so it sees the words, and a saved note does not appear by itself when you come back: you ask for it. If your tool is Claude Code, Codex, Gemini CLI, OpenCode or Copilot CLI and you want the line kept from the model, use the hook plugin.

Notes are plain text in `~/.parking-note`, shared with the `park` command. Do not store passwords. The server itself sends nothing anywhere, but your tool sends what the model sees to the model's maker.

In Claude Code: `/plugin install parking-note-mcp --marketplace santhoshravindran7/parking-note`
