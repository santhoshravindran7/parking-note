# Parking note

Before you leave a project, ask to park one line in your own words. When you come back, ask for your parking notes. You get exactly that line, how long ago you wrote it, and what changed in git since.

It has one skill, `park`, which runs a small program on your own computer: `node skills/park/scripts/note.js`. It needs Node 18 or newer, and it reads git history with your own `git`.

- Notes are plain text files in `.parking-note` in your home folder. The program sends nothing anywhere. Do not store passwords.
- The model handles your line, so it sees the words, and your tool sends what the model sees to the model's maker.
- A note does not appear by itself when you come back. You ask for it.
- The program writes outside the project folder, so Codex may ask you to allow that.

This version has no hooks. The hook version, which you install from the [repository](https://github.com/santhoshravindran7/parking-note), keeps your line from the model, shows the note with your first message, and can stop the AI from pushing or deploying while a note is on hold.
