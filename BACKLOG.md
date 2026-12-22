# Consultant-MCP backlog

Open items. Feedback reports that are declined get a line under "Not doing, and why".

## Open

- Morphology is an ending model (src/search/morph.ts). It joins fleeting о/е in -ок/-ек/-ец and -ем after a vowel;
  other alternations such as день / дня are not joined. The native program also joins derived words
  (убыток + убыточный) and may differ by a few percent; homographs of other parts of speech can be joined
  (ПРАВ → ПРАВАЯ). Synonyms of the native program are not reproduced.
- Files of the database that are known but not used. NX3 / RX3 field 243 (COMMON_INDEX_OGL): word index of the
  contents headings, could rank an act higher when the words stand in its headings. CONSREFS.NX0 (BACK_REF): NX4 of all
  banks merged, could tell which banks link to a document. NX2 101, NX3 111, NX4 106, NX5 104: documents by the
  date their text, contents, links or files last changed. CONSVIEW.NX0: empty dictionaries of the program's views.
- Not decoded: NX3 122 (7-byte keys, with DT3 122: probably similar documents). The end of KUB is a zip closed with a
  password and stays closed; the names of card codes before it are plain.
- Rubrics (src/index/rubricator.ts): the codes of fields 193, 196, 210, 211 and 269 stand in the card and in NX1, those
  of field 73 only in NX1. Every code of field 73 is named (127 banks of 132; IVRD, KGL, ORNN, PRSOJ and PRSSP have
  none); on ACN the index and the cards agree on field 193 for all documents. Field 61 of acts holds a few codes of
  dispute categories, a third of them without a name: not used.
- Attached files: text of XLS, DOC and PDF is not extracted (the link gives the file).
- Card layouts: act (date 6; Belarus authority 4, federal 84), practice = court decisions and BEARB (kind 4,
  numbers 5, date 10, publication 14, court/author 64, first instance 33/66, judges 39, digest 256..266),
  material (date 12, author 64).
- Chats that load tools on demand (Claude through the remote-devices bridge, ChatGPT Desktop) may answer a legal
  question by web search: the bridge appears not to pass the server instructions. A line in the user's profile
  preferences ("legal questions: Consultant-MCP first") is the reliable fix.
- CI: `.github/workflows/ci.yml` (build + unit tests; database tests skip without a database).

- What the found decisions rest on - c081. A ruling that changed the practice (Constitutional Court N 34-П, 974 documents
  link to it) was not found because it lacks one word of the query. The acts of the supreme courts most linked from the
  documents found would show it; the cost of reading the links of the hits is to be measured first.
- One article compared between two editions - a4d1: "unchanged" or the changed paragraphs only.

## Not doing, and why

- A brief list without snippets - e874, c081, 297d. The large answers were asked for with limit=30..40; `card` with `items`
  compares cases.
- Another order of forms by the party and the action in the title - 297d. One case, and a more exact title found the form.
- A condition that leaves out an outcome - c081. Every result shows its outcomes, all of them.
- The warning about an old database only once - e874, a4d1. The server cannot tell one chat from another.

- Reading a decision from its end - 94c0, e34a. The end is boilerplate: in the decisions compared the reasoning stands in
  the middle, and the last 2,500 characters repeat the limits of cassation and the operative part. «Выводы суда» of the
  card is in nearly every court decision (about 440 characters); what it leaves out is found with `read what=find`.
- One word found in several documents by one call - f8a3, f386. The answers were complete without it; `card` with `items` compares, `card` names the files.
- Links to paragraphs in `read what=text` - f386. They would lengthen every answer; `find` and `article` give them.
- A mark that a letter rests on a repealed act - f386. No field of the card tells it.
- Showing only rubrics whose own name holds all the words of `dispute` - 94c0. Tried: «поставка неустойка» then gave only
  a leasing category. The example in the description was replaced instead.
- Counts of the paragraph and document modes when a phrase finds nothing - 2300. Two more full searches; the
  document count comes free (`documents_with_all_words`), the paragraph count would need its own pass.
- A tool for the current value of a reference figure (базовая величина) - d984. Too narrow: the справка
  «Размер базовой величины в Республике Беларусь» (BELAW 112723) is found by a title search.
- Server instructions as a fix for deferred tools - 8d13, 17f4. The server sends them; the client bridge drops them.
