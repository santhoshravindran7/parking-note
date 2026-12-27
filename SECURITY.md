# Security

Please report a security problem in private: on GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a public issue for it.

Please include what you did, what happened, and the version (`park --version`). There is no bounty. Only the newest version gets fixes.

## What to know

- Notes are plain text files in `~/.parking-note`, readable only by your user. They are not encrypted. Do not store passwords. The password check only guesses.
- `park` makes no network connections. `npx` and `npm` download the package from npm.
- `npx parking-note` can run something else: `npx` first looks for a copy in the folder you are in, and that folder's `.npmrc` can name another registry. In a project you do not trust, use the installed command (`npm install -g parking-note`) or the plugin. The one-click Cursor link and the MCP Registry entry use `npx`.
- With the hooks, the line is stopped before the model is called. The README lists when it can still reach the model.
- A `hold:` note is a brake against mistakes, not a security boundary. A script can get past it. The AI reads a held note when it is stopped.
- `park back` starts your coding tool with the session ID and folder from your notes file. IDs that are not plain names are refused, and no shell is used.
- With the MCP server, the model handles the line, so the line goes to the maker of that model.
- `park` reads git repositories you may not trust. It does not run programs that their settings name. A way around that is a security problem: please report it.
