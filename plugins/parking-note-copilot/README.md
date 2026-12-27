# Parking note for GitHub Copilot CLI

Leave one line in your own words before you leave a session. When you come back you see exactly that line, how long ago you wrote it, and what changed in git.

| Type | What happens |
| --- | --- |
| `/parking-note:park your line` | saves the line, word for word |
| `/parking-note:park` | shows your notes for this project, with what changed in git |
| `/parking-note:park done` | clears them |
| `/parking-note:park list` | shows notes from all projects |
| `/parking-note:park back` | gives you the command that opens the session a note was left in |
| `/parking-note:park hold: your line` | saves the line, and stops the AI from pushing, merging, publishing or deploying from this project until you clear it |

Copilot does not show the note by itself when you come back: type `/parking-note:park` to see it.

To install it:

```
copilot plugin marketplace add santhoshravindran7/parking-note
copilot plugin install parking-note@parking-note
```

## How it works

Two hooks, which are small commands on your own computer, run `node app/bin/park.js`:

- `userPromptSubmitted` catches the command above and answers it before the model is called. Your line is not sent to the model.
- `preToolUse` looks at a command the AI wants to run, and refuses it only while a note is on hold. The refusal shows the AI the words of that note, so the model sees them then. It is a brake, not a lock: the AI can find ways around it. If the hook itself fails, the command goes ahead.

The skill in `skills/park` is only there so that Copilot knows the command. The model cannot start it. If the hook did not run, for example with no `node` on your computer, the skill tells the model to say that nothing was saved. If you do not see "Parked", it was not saved.

Notes are plain text in `~/.parking-note`. The plugin sends nothing anywhere. Do not store passwords. Needs Node 18 or newer. Tested on Linux. The hold uses `bash`, so it does not work in Copilot CLI on Windows without it.

`app/`, `skills/` and `com.github.copilot/` are written by `scripts/sync.js` at the top of the [repository](https://github.com/santhoshravindran7/parking-note). Change them there.
