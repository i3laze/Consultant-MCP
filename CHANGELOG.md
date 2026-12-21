# Consultant-MCP: what changed, newest first

The `feedback` tool (`action=whats_new`) reads this file from disk. A section starts with `## <version> (<YYYY-MM-DD>)`;
write what a chat using the server would notice, not how it was built.

---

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
