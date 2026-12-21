# Consultant-MCP: what changed, newest first

The `feedback` tool (`action=whats_new`) reads this file from disk. A section starts with `## <version> (<YYYY-MM-DD>)`;
write only significant changes, as a chat using the server would notice them, not how they were built.

---

## 0.13.6 (2026-12-21)

- `feedback` reports carry an Environment line: Node version, Windows version, the MCP client and its version,
  and whether the ChatGPT plugin started the server. Damaged banks that search skips are named too.

## 0.13.5 (2026-12-21)

- NODE.md: checks `node --version`; with no Node it installs the portable one into the user profile and the user PATH,
  without admin rights; with an older Node it leaves the choice (update, or remove and install the portable one) to
  the user. `setup` and the install prompts point to it.

## 0.13.4 (2026-12-21)

- `setup` warns when `node` is not on PATH: the ChatGPT plugin starts the server with the command `node`.

## 0.13.3 (2026-12-21)

- `search` returns `skipped_banks`: damaged banks of the database that were not searched, so that "not found"
  is not taken for "does not exist".

## 0.13.2 (2026-12-21)

- `setup` ends with the next step for each client, including the ChatGPT plugin commands.

## 0.13.1 (2026-12-21)

- `feedback` asks to depersonalise the task and the call arguments: names, companies, case numbers, addresses
  and sums become `<фамилия>`, `<организация>`, `<номер дела>`, `<адрес>`, `<сумма>`.
- A GitHub report loses this computer's profile path, account and computer name before the link is built
  (`%USERPROFILE%`, `<пользователь>`, `<компьютер>`).
- zod 4.6.7: fixes GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized arrays).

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
