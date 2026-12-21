# For an AI agent asked to add or install this MCP server

The request may be as short as "add MCP https://github.com/i3laze/Consultant-MCP". Install all of it:

0. Node.js 22+ must be on PATH as `node`: the ChatGPT plugin and the clients start the server with the command `node`.
   Follow NODE.md (Russian; the PowerShell block is the same in any language):
   - `node --version` gives 22 or newer: nothing to do;
   - Node is there but older: install nothing; ask the user whether to update it or to remove it and install the
     portable one;
   - no Node: install the portable one into the user profile, no admin rights needed (`%LOCALAPPDATA%\Programs\nodejs`,
     appended to the user PATH).
   Never put a path to node.exe into the plugin files or edit `~/.codex/plugins/cache`. The clients read PATH when they
   start: tell the user to restart ChatGPT or Claude.
1. Server: clone, `npm install`, `npm run build`. Read this file and the output of `setup`: it names the next step.
2. Ask the user for the ConsultantPlus installation folder(s) (where `cons.exe` and `BASE\BASELIST.CFG` are).
   Do not guess and do not search the disks. Run `node dist/cli.js setup --base "<folder>"` for each.
3. Connect it to the client you run in:
   - **ChatGPT Desktop: install the plugin, in addition to the server** - without it the server does not work in
     Chat mode (Work mode and Codex also work with an `[mcp_servers]` entry alone). In the repository folder:
     - `[Environment]::SetEnvironmentVariable('CONSULTANT_MCP_SERVER', (Resolve-Path '.\dist\server.js').Path, 'User')`
       (ChatGPT runs its own copy of the plugin, which finds the server by this variable);
     - `codex plugin marketplace add .\chatgpt`
     - `codex plugin add consultant-mcp@consultant-mcp`
     - Check: `codex plugin list` shows `consultant-mcp`.
     - If `~/.codex/config.toml` has an `[mcp_servers]` entry for this server, ask the user whether to remove it
       (with the plugin it starts a second copy) and remove it only if they agree.
   - Claude Code: `claude mcp add --scope user Consultant-MCP -- node "<repo>\dist\server.js"`.
   - Claude Desktop: `scripts\Register-ConsultantMcp.ps1` in a separate window; it waits for the app to close.
4. In the answer, say what was installed: the server, the setup (databases, link port) and, for ChatGPT, the plugin.
   Then tell the user to restart the client and, in a new chat, ask it to call `databases`.

Update: `git pull`, `npm install`, `npm run build`, restart the client; the plugin is not reinstalled.

Details: README.md (Russian), chatgpt/README.md.
