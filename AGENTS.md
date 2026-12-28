# For an AI agent asked to add or install this MCP server

The request may be as short as "add MCP https://github.com/i3laze/Consultant-MCP". Install all of it:

0. Node.js 22+ is needed to build and run the server. Follow NODE.md (Russian; the PowerShell block is the same in
   any language):
   - `node --version` gives 22 or newer: nothing to do;
   - Node is there but older: install nothing; ask the user whether to update it or to remove it and install the
     portable one;
   - no Node: install the portable one into the user profile, no admin rights needed (`%LOCALAPPDATA%\Programs\nodejs`,
     appended to the user PATH).
1. Server: clone, `npm install`, `npm run build`.
2. Ask the user for the ConsultantPlus installation folder(s) (where `cons.exe` and `BASE\BASELIST.CFG` are).
   Do not guess and do not search the disks. Run `node dist/cli.js setup --base "<folder>"` for each.
3. Connect it to the client you run in, with the command `setup` printed (full paths to node.exe and the server):
   - ChatGPT Desktop (Work mode) and Codex: `codex mcp add Consultant-MCP -- "<node.exe>" "<repo>\dist\server.js"`.
     Chat mode of ChatGPT Desktop does not get local MCP tools (openai/codex#38162): the server works in Work mode.
   - Claude Code: `claude mcp add --scope user Consultant-MCP -- "<node.exe>" "<repo>\dist\server.js"`.
   - Claude Desktop: the app rewrites `claude_desktop_config.json` from memory, so an entry added while it runs is
     lost, and an agent running inside the app stops when it quits. Give the user the steps: quit the app (tray
     icon > Quit), open the file (Settings > Developer > Edit Config shows it), add the `"Consultant-MCP"` entry
     `setup` printed under `mcpServers` keeping the other entries, start the app.
4. In the answer, say what was installed: the server, the setup (databases, link port) and the client it was added to.
   Then tell the user to restart the client and, in a new chat, ask it to call `databases`.

Update: `git pull`, `npm install`, `npm run build`, restart the client; the client registration stays.
Once a week the server asks GitHub for the number of the latest release and, when it is newer, an answer asks you to
offer the update; do it only after the user's yes. Off: `node dist/cli.js setup --update-check off`.

Details: README.md (Russian), NODE.md.
