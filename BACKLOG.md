# Consultant-MCP backlog

Open items. Feedback reports that are declined get a line under "Not doing, and why".

## Open

- Morphology is an ending model (src/search/morph.ts). It joins fleeting о/е in -ок/-ек/-ец and -ем after a vowel;
  other alternations such as день / дня are not joined. The native program also joins derived words
  (убыток + убыточный) and may differ by a few percent; homographs of other parts of speech can be joined
  (ПРАВ → ПРАВАЯ). Synonyms of the native program are not reproduced.
- Federal base: 11 banks work end to end (search, card, text, links); LAW.DT2 is cut short and IVKP has no DT1 on
  the test computer - recheck after a full update.
- Card layouts: act (date 6; Belarus authority 4, federal 84), practice = court decisions and BEARB (kind 4,
  numbers 5, date 10, publication 14, court/author 64, first instance 33/66, judges 39, digest 256..266),
  material (date 12, author 64).
- Chats that load tools on demand (Claude through the remote-devices bridge, ChatGPT Desktop) may answer a legal
  question by web search: the bridge appears not to pass the server instructions. A line in the user's profile
  preferences ("legal questions: Consultant-MCP first") is the reliable fix.
- CI: `.github/workflows/ci.yml` (build + unit tests; database tests skip without a database).

## Not doing, and why

- Counts of the paragraph and document modes when a phrase finds nothing - 2300. Two more full searches; the
  document count comes free (`documents_with_all_words`), the paragraph count would need its own pass.
- A tool for the current value of a reference figure (базовая величина) - d984. Too narrow: the справка
  «Размер базовой величины в Республике Беларусь» (BELAW 112723) is found by a title search.
- Server instructions as a fix for deferred tools - 8d13, 17f4. The server sends them; the client bridge drops them.
