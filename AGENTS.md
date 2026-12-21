# For an AI agent asked to add or install this MCP server

The request may be as short as "add MCP https://github.com/i3laze/Consultant-MCP". Install all of it:

1. Server: clone, `npm install`, `npm run build`.
2. Ask the user for the ConsultantPlus installation folder(s) (where `cons.exe` and `BASE\BASELIST.CFG` are).
   Do not guess and do not search the disks. Run `node dist/cli.js setup --base "<folder>"` for each.
3. Connect it to the client you run in:
   - **ChatGPT Desktop / Codex: the plugin is required, in addition to the server.** Run
     `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\Install-ChatGptPlugin.ps1`.
     It sets `CONSULTANT_MCP_SERVER` and installs the plugin from the `chatgpt` folder of this repository.
     If it reports an `[mcp_servers]` entry for this server in `~/.codex/config.toml`, tell the user; do not edit it.
   - Claude Code: `claude mcp add --scope user Consultant-MCP -- node "<repo>\dist\server.js"`.
   - Claude Desktop: `scripts\Register-ConsultantMcp.ps1` in a separate window; it waits for the app to close.
4. In the answer, say what was installed: the server, the setup (databases, link port) and, for ChatGPT, the plugin.
   Then tell the user to restart the client and, in a new chat, ask it to call `databases`.

Details: README.md (Russian), chatgpt/README.md.
