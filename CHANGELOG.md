# Changelog

## 0.2.0

- `park back`: opens the AI session a note was left in, in its own folder. Claude Code, Codex, Gemini CLI, OpenCode and Copilot CLI.
- `hold:` at the start of a note stops the AI from pushing, merging, publishing or deploying from that project until you clear the note.
- `park list` shows notes from all projects, newest first, numbered, with the tool and what changed since.
- `park install` adds one more hook. Run it again after updating. Codex asks you to review the new hook.
- Copilot CLI has a plugin folder of its own, in the Agent Plugins 1.0.0 layout. The commands stay the same.

## 0.1.0

First public version.

- `park` in a terminal: save one line per project, see it again with the time away and what changed in git.
- `park install` for Claude Code, Codex, Gemini CLI, OpenCode and Copilot CLI (Mac and Linux).
- Plugins and extensions for the same tools, without `park install`.
- `park mcp`: a local MCP server for other tools.
