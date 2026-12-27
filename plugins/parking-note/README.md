# Parking note, plugin for Claude Code, Codex and Copilot CLI

Leave one line in your own words before you leave a session. When you come back you see exactly that line, how long ago you wrote it, and what changed in git.

| Tool | Save a line | See it again |
| --- | --- | --- |
| Claude Code | `/parking-note:park your line` | at the start of a session, on resume, and with your first message after 30 minutes away |
| Codex | `park: your line` | with your first message |
| Copilot CLI | `/parking-note:park your line` | when you type `/parking-note:park` |

To install it in Claude Code:

```
/plugin install parking-note --marketplace santhoshravindran7/parking-note
```

`done` in place of a line clears your notes here, `list` shows notes from all projects, and `back` gives you the command that opens the session a note was left in. A line that starts with `hold:` also stops the AI from pushing, merging, publishing or deploying from this project until you clear it. It is a brake, not a lock: the main README has its limits.

It works through hooks: small commands on your own computer that run `node app/bin/park.js`. The hook stops the line before the model is called. If the tool does not run the hook (Codex until you trust it, or no `node` on your computer), the line goes to the model and is not saved. If you do not see "Parked", it was not saved.

What runs, and when. Each one is the same program with a different word after it:

- When a session starts (Claude Code, Codex): shows your open notes for this project.
- When you send a message: saves or shows a note if the message is the command above, and otherwise lets it through unchanged. In Claude Code and Codex it also shows your note after 30 minutes away.
- Before the AI runs a shell command or an MCP tool: refuses it if a note is on hold and the command pushes, merges, publishes or deploys. The refusal shows the AI the words of that note, so the model sees them then. Otherwise it does nothing.

It reads your project's git history with your own `git`, and changes nothing in it.

Notes are plain text in `~/.parking-note`, with the project folder, the branch and commit, the names and checksums of files with uncommitted changes, and the id of the session you were in. Empty files in `~/.parking-note/seen` remember when a session was last active; old ones are cleared out after 14 days. The plugin sends nothing anywhere. Do not store passwords. Needs Node 18 or newer. Tested on Linux.

For Copilot CLI, the marketplace now installs the folder `plugins/parking-note-copilot`. The Copilot files here are kept for people who installed this folder directly.

`app/` is a copy of the code at the top of the repository, written by `scripts/sync.js`. Change it there.
