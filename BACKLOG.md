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
- Rubrics, decoded and not used yet: SYSTEM\RUBRICATOR.CFG (4.6 MB, plain). u32 at 0x81 + 4i = offset of dictionary i
  (8 of them); at that offset + 10 eight u32: name, count, codes (u16), levels (u8), -, names (u32 each), -, parents
  (u16 index, 0xffff = root); every array is followed by one more byte. A name = u16 length (with the final 0),
  u8 255 - length, CP866 text, 0.
  Dictionary 0 (60000..) outcome of FAS cases, field 269; 1 (40000..) outcome of a court case, field 193; 2 kind of
  dispute, field 196; 3 (10001..19636) dispute categories of courts of general jurisdiction, field 210; 5 (50001..58517)
  the same of commercial courts, field 211; 4 and 6 repeat 3 and 5 as flat lists; 7 (30001..32787) subjects of the
  whole database, field 73. Fields 193, 196, 210, 211 and 269 are in the card (u16 codes) and in NX1; 73 is only in
  NX1. Checked on all banks: every code of field 73 is named (127 banks of 132, 101,751 keys), the card codes
  on a sample of 150 documents a bank as well. IVRD, KGL, ORNN, PRSOJ and PRSSP have an empty field 73.
- Attached files: text of XLS, DOC and PDF is not extracted (the link gives the file).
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
