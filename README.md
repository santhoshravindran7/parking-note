<img src="plugins/parking-note-mcp/assets/logo.svg" alt="" width="72" height="72">

# Parking note

**A sticky note for your AI coding tool.** Write one line before you step away. Start it with `hold:` and your AI is stopped from publishing until you clear the note. When you come back, your words are waiting, with what changed.

| | |
| --- | --- |
| **Friday, 6 pm.** You have to go. | You leave the note `hold: don't publish until Ana approves the prices`, ask the AI to finish the job, and go. |
| **7 pm.** The AI finishes and runs `git push`. | It's refused. The AI is shown your note, and stops there. |
| **Monday, 9 am.** You open the project. | Your note is there: when you left it, and what changed since. You clear it, and the push can go through. |

![A person parks the note "hold: don't publish until Ana approves the prices". The AI tries git push and a gate comes down. Two days later, park back 1 opens the same session, the note is cleared, and the push goes through.](https://santhoshravindran7.github.io/parking-note/demo.gif)

*A drawn demo, shortened. [Try it with your own note](https://santhoshravindran7.github.io/parking-note/).*

- **It holds your AI.** Start the line with `hold:` and your AI is stopped when it tries to push, merge, publish or deploy from that project, until you clear the note.
- **It takes you back.** `park list` shows your loose ends from five coding tools. `park back 1` opens that exact session again. This one needs the command in your terminal: [install it there too](#install).
- **It tells you what moved.** Your line comes back word for word, with the commits and files that changed since.

```
/plugin install parking-note --marketplace santhoshravindran7/parking-note     in Claude Code
```

[Codex, Gemini CLI, Copilot CLI, OpenCode, Cursor and the terminal](#install) are further down.

It is a small command, `park`, and it works inside Claude Code, Codex, Gemini CLI, OpenCode and Copilot CLI. Free, MIT licence, no account, no tracking, no dependencies. [Website](https://santhoshravindran7.github.io/parking-note/)

## Why not a notes app?

| | Notes app | The tool's session list | A memory file such as CLAUDE.md | Parking note |
| --- | --- | --- | --- | --- |
| Your own words | yes | only if you name the session | yes, written for the AI | yes |
| Opens the right session | no | yes, in its own tool | no | yes, in five tools |
| Shows what changed since | no | no | no | yes, from git |
| Can stop the AI | no | no | asks it to | yes, with `hold:` |

**And queued messages?** A queued message tells the AI what to do next, and it runs once the current step or task ends. A parking note tells you where you left off, whenever you come back. If you already know the next instruction, queue it. If the next step is your own decision, park it.

## Install

You need Node 18 or newer. Tested on Linux and macOS. The runs inside the coding tools themselves were on Linux.

```
git clone https://github.com/santhoshravindran7/parking-note
npm install -g ./parking-note
park install claude        or codex, gemini, opencode, copilot, all
```

Keep the folder: npm links to it. Reading this on npmjs.com? Then `npm install -g parking-note` replaces the first two lines.

`park install` adds our entries to the tool's own settings. A file that was there before is copied next to itself first (`...parking-note-backup-...`). `--dry-run` shows the exact change and writes nothing. `park uninstall <tool>` removes our entries and our own files; the backups and your notes stay. Not on Windows yet: `install` refuses there.

**Updating:** after `git pull` or a new version from npm, run `park install <tool>` again. From 0.1.0 this matters: without it, `hold:` cannot stop anything, and `park` tells you so.

### Or from the tool's own marketplace

You do not need `npm install` for these. In Claude Code and Copilot CLI the command then has a longer name, `/parking-note:park`; with `park install` it is `/park`.

| Tool | Install |
| --- | --- |
| Claude Code | `/plugin install parking-note --marketplace santhoshravindran7/parking-note` |
| Codex | `codex plugin marketplace add santhoshravindran7/parking-note`, then `codex plugin add parking-note@parking-note` |
| Gemini CLI | `gemini extensions install https://github.com/santhoshravindran7/parking-note` |
| Copilot CLI | `copilot plugin marketplace add santhoshravindran7/parking-note`, then `copilot plugin install parking-note@parking-note` |
| OpenCode | once the package is on npm: add `"plugin": ["parking-note"]` to `opencode.json` |

If you use both ways, the plugin stays quiet and the `park install` form does the work, so nothing is saved or shown twice. After `park uninstall`, the plugin takes over again if it is still there.

- **Codex, both ways:** after `park install codex`, Codex asks you to trust the new hooks. Until you do, the plugin is already quiet, so `park:` lines go to the model and are not saved.
- **Gemini CLI, both ways:** Gemini reports a conflict for `/park` at every start and renames the commands. They all still save, once each.
- **Copilot CLI, both ways:** only `/park` works then, not `/parking-note:park`.

### Or as an MCP server, for Cursor and others

[Add to Cursor](https://cursor.com/en/install-mcp?name=parking-note&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsInBhcmtpbmctbm90ZSIsIm1jcCJdfQ%3D%3D) (works once the package is on npm), or [install the package](#install) and give your tool the command `parking-note` with the argument `mcp`. Settings for Cursor, VS Code, Windsurf, Zed, Claude Desktop, Cline, Goose and OpenCode are in [docs/mcp.md](docs/mcp.md).

This is a weaker form. The AI model handles your line, so it sees the words, and the note does not appear by itself: you ask for it. The marketplaces above also list it, as `parking-note-mcp`. It is a separate plugin on purpose, so that nobody who installs `parking-note` hands their line to the model without knowing.

## In a terminal

```
park 'next: fix the retry test'   save a note for this project
park -                            type the line next, then Enter and Ctrl-D
park                              show open notes and what changed since
park done                         clear all notes here (park done 2 clears one)
park list                         notes in all projects, newest first, numbered
park back                         open the AI session a note was left in (park back 2 for number 2)
park 'hold: not before Ana says'  also stop the AI from pushing, merging, publishing or deploying
```

On macOS and Linux use single quotes. Without quotes, or in double quotes, your shell changes parts of the line before `park` sees it: `$50` can become `0`, and text in backticks is run. If the line has an apostrophe in it, use `park -`. The command is also installed as `parking-note`, in case another `park` is in the way.

"What changed" comes only from git: new commits with up to three titles, files whose contents differ from when you left the note, and a switched branch. Without git you see only how long ago it was.

When it cannot be sure, it leaves a file out rather than guess. So a change of line endings only is usually not reported, and it can miss changes to files that git passes through a program, such as Git LFS, and to very large files. That is on purpose: `park` never runs a program that the project's git settings name, and never lets git fetch anything.

### Going back

`park back` runs the tool's own resume command, for example `claude --resume <id>`, in the folder the session was started in. It works for notes left inside Claude Code, Codex, Gemini CLI, OpenCode and Copilot CLI. A note from a plain terminal or from the MCP server has no session to open. The tool must still have the session, and options you started it with, such as a model, are not kept. Inside a coding tool, `/park back` prints the line to paste in a terminal.

### On hold

A `hold:` note is a brake, not a lock. Before the AI runs a command, our hook reads it and refuses `git push`, `git merge`, `gh pr merge`, `npm publish` and similar, common deploy commands, and `park done`. Know its limits:

- It reads the command, it does not run it. A script or alias that pushes inside is not seen, and very unusual quoting could hide a push. For something that must never happen, also protect the branch on GitHub.
- Leave the note before you give the AI its next job. A tool that is busy may queue your line, and nothing is on hold until you see "Parked". `park 'hold: ...'` in a terminal in that project saves at once.
- It covers tools where Parking note is set up and its hooks run. Cursor and the MCP server alone do not hold anything.
- The hooks look at shell commands and at MCP tools that merge or push. An AI that sets out to get past it could edit your notes or the tool's settings with its file tool.
- If the notes file is damaged, these commands are refused until you have looked at it. If it can't be read at all, nothing is held.
- It covers this copy of the project, not another clone or worktree.
- It does not stop you, or commands you type yourself.
- It is the one kind of note the AI gets to read, at the moment it is stopped.

## Inside your coding tool

| Tool | You type | Note shown when you come back |
| --- | --- | --- |
| Claude Code | `/park your line`; from the marketplace `/parking-note:park your line` | at start, on resume, and with your first message after 30 minutes away in an open session |
| Gemini CLI | `/park your line` | at start |
| OpenCode | `/park your line` | as a pop-up at launch |
| Codex | `park: your line` | with your first message in a session, or the first after 30 minutes away. If you resume sooner, Codex may show nothing: type `park:` |
| Copilot CLI | `/park your line`; from the marketplace `/parking-note:park your line` | no; type the command alone |
| Cursor | not in the chat; use the terminal or the MCP server | no |

**When a line can reach the model.** Our hook stops the line before the model is called. If the tool does not run the hook, it treats the line as a message to the model, and nothing is saved:

- Codex, until you trust our hooks when it asks, also with the plugin. Codex then shows an ordinary reply and no sign that the line was not saved.
- Gemini CLI, in a folder you chose not to trust. The reply should then say that nothing was saved.
- Any tool, if `node` cannot be found, or if you moved or removed this package without `park uninstall`.
- After `park uninstall`, in Codex, Gemini CLI and OpenCode.
- Always, with the MCP server.

If you do not see "Parked", the line was not saved. Gemini CLI also prints "This request failed" under a saved line: that is its way of saying that no model was called.

If `park install all` says "not found" for a tool you have, start that tool once first, or name it: `park install claude`.

## As an MCP server

`park mcp` is a local MCP server, for tools that can start one. [Install the package](#install) once, then the tool starts the server by itself:

```
parking-note mcp
```

In Claude Code: `claude mcp add --scope user parking-note -- parking-note mcp`. Many other tools take this in their settings file:

```json
{ "mcpServers": { "parking-note": { "command": "parking-note", "args": ["mcp"] } } }
```

OpenCode, Zed and Goose use another shape: see [docs/mcp.md](docs/mcp.md). Once the package is on npm, `npx -y parking-note mcp` works too, but `npx` can run a copy it finds in the project folder, so use it only in folders you trust.

Then ask in your own words, for example "park this: fix the retry test next" or "show my parking notes".

| MCP tool | What it does |
| --- | --- |
| `parking_note_save` | saves your line for this project |
| `parking_note_show` | shows open notes and what changed in git |
| `parking_note_clear` | clears the notes you name, or all of this project |
| `parking_note_list_projects` | notes in all projects |

There are two prompts as well, `park` and `show`. In Claude Code put the line in quotes: `/mcp__parking-note__park "fix the retry test next"`. Without quotes Claude Code passes on only the first word as the line, and the model has to find the rest.

How this differs from `park install`:

- **The model handles your line and sees it.** It is told to pass on your exact words, but that is a request, not a guarantee. The answer shows what was saved, so have a look.
- **The note does not appear by itself.** You ask for it, or type `park` in a terminal.
- The model also sees the commit titles, file and branch names that go with a note. They are marked as data, not instructions.
- Long notes are shortened to 3000 characters, and at most the 10 newest are shown. `park` in a terminal shows everything.
- A line that looks like a password is refused, and there is no way around it here. Use the terminal.

**Which project.** The folder the model names, else the one your tool says is open, else the folder the server was started in. Your home folder, a folder above it and the plugin's own folder never count as a project. If nothing else is known, if several projects are open, or if the open one is not on this computer, nothing is saved and the model is asked to name the folder. Each answer shows which project it used. In Copilot CLI, after `/cwd` the server still uses the folder you started in. Start Copilot again, or name the folder.

## Good to know

- Notes are plain text in `~/.parking-note` (or `PARKING_NOTE_HOME`), readable only by your user. `park` itself sends nothing anywhere.
- Do not park passwords. `park` refuses lines that look like one, but it only guesses. `park --anyway '...'` saves it regardless. The tool you typed in may keep the line in its own history either way.
- With `park install`, the note is shown to you, not to the model. The cases above are the exception. With the MCP server the model always sees it.
- Your note stays until `park done`. If you move the project folder, `park list` still shows the note under the old path.
- Settings files that we could not save back unchanged (with comments, very long numbers, or bytes that are not UTF-8) are left alone, with a message.

## Author

Made by [Santhosh Kumar Ravindran](https://github.com/santhoshravindran7). An independent open source project under the [MIT licence](LICENSE).

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)
