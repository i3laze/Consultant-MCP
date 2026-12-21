# Consultant-MCP: what changed, newest first

The `feedback` tool (`action=whats_new`) reads this file from disk. A section starts with `## <version> (<YYYY-MM-DD>)`;
write what a chat using the server would notice, not how it was built.

---

## 0.13.2 (2026-12-21)

- `setup` ends with the next step for each client: for ChatGPT Desktop / Codex the plugin commands, marked as
  required in addition to the server; for Claude Code and Claude Desktop how to connect the server.
- README "Установка" has the plugin commands and a client table in place; check with `codex plugin list`.
- A `[mcp_servers]` entry for this server in `~/.codex/config.toml` next to the plugin starts a second copy: the
  installing AI asks the user whether to remove it and removes it only with their consent.
## 0.13.1 (2026-12-21)

- `feedback` asks to depersonalise the task and the call arguments: names, companies, case numbers, addresses
  and sums become `<фамилия>`, `<организация>`, `<номер дела>`, `<адрес>`, `<сумма>`.
- A GitHub report loses this computer's profile path, account and computer name before the link is built
  (`%USERPROFILE%`, `<пользователь>`, `<компьютер>`).
- zod 4.6.7: fixes GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized arrays). Tool schemas are unchanged.
- Installation: AGENTS.md and the top of README tell an AI that ChatGPT Desktop / Codex needs the plugin in
  addition to the server; README has ready install prompts for Claude and ChatGPT.
## 0.13.0 (2026-12-21)

- Tools: `search`, `read`, `card`, `editions`, `links`, `databases`, `vocabulary`, `feedback`.
- `read` reads by `what`: `article`, `outline`, `text`, `find`, `fragments`.
- `search` puts the act itself first when a title is given, also together with text words.
- `search` that finds nothing because of requisites (dates, kind, authority, number) returns `without_filters`:
  how many documents the words find without them and the newest date among those.
- `editions`: a future edition is a change already adopted but not yet in force.
- Database folders and the link port come from the installation settings (`node dist/cli.js setup`); with no
  database configured, ask the user for the folder and call `databases` with `add_folder`.
- `feedback` returns a link to a prefilled GitHub issue that the user submits; `action=whats_new` lists changes.
