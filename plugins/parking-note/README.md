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

`done` in place of a line clears your notes here, and `list` shows notes from all projects.

It works through hooks: small commands on your own computer that run `node app/bin/park.js`. The hook stops the line before the model is called. If the tool does not run the hook (Codex until you trust it, or no `node` on your computer), the line goes to the model and is not saved. If you do not see "Parked", it was not saved.

Notes are plain text in `~/.parking-note`. The plugin sends nothing anywhere. Do not store passwords. Needs Node 18 or newer. Tested on Linux.

`app/` is a copy of the code at the top of the repository, written by `scripts/sync.js`. Change it there.
