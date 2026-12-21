# Consultant-MCP backlog

Open items, newest decisions first. Feedback reports that are declined get a line under "Not doing, and why".

## Open

- Morphology is an ending model since 0.8.0 (src/search/morph.ts); since 0.8.9 it joins fleeting о/е in -ок/-ек/-ец
  and -ем after a vowel (other alternations such as день / дня are not joined). The native program also joins
  derived words (убыток + убыточный: "убыток" 29533 there vs 27542 here, equal with убыточн* added). It may join homographs of other parts of speech (ПРАВ → ПРАВАЯ). Synonyms of the native program are not
  reproduced. The paragraph-mode parity counts above are measured with `morphology: false`.
- Spare monthly update of the Belarus base: install and check that RX2 and the main index are read correctly.
- Federal base (checked 2026-12-21): 11 banks work end to end (search, card, text, links); LAW.DT2 is cut short
  and IVKP has no DT1 - recheck after the owner's full update. Card layouts (0.9.2): act (date 6; Belarus
  authority 4, federal 84), practice = court decisions and BEARB (kind 4, numbers 5, date 10, publication 14,
  court/author 64, first instance 33/66, judges 39, digest 256..266), material (date 12, author 64).
- GitHub: CI is in `.github/workflows/ci.yml` (build + unit tests; database tests skip, 5 of 17 run without one);
  the reverse-engineering probes moved to `..\Consultant-MCP-probes` (only `scripts/dev/tool.mjs` stays).
  Licence: MIT (2026-12-21). Published 2026-12-21: https://github.com/i3laze/Consultant-MCP (one initial commit;
  the earlier local history is kept only in the local branch old-history).

## Done

- 2026-12-21, 0.8.8 (feedback ec88): `closest` (best 3 documents with all the words) and `title_matches` when a
  search finds nothing; `not_in_force` and `edition_from` in every result (asked earlier in d5b5: the card is read
  for the title anyway); links open one at a time, so two clicks in a row no longer start a second program.
- 2026-12-21, 0.8.7 (feedback 2300): quoted phrases in `query`/`title` as in the program; `documents_with_all_words`
  when a phrase/near/paragraph search finds nothing (free: the candidates the search already had); `link` in
  `read_article` and "cite with the link" in the reading tools' descriptions.

- 2026-12-21, 0.8.6: search 2–4× faster with identical results (ids first, positions only for the candidates,
  a cached directory of the paragraph-start lists, lazy snippets, stamps checked every 1.5 s); "being updated"
  warning and answer; background warm-up; `list_banks` counts without hidden documents, as the program's
  statistics. Checked on the update of 2026-12-21 (base of 2026-11-27): native 3058 / 690.

- 2026-12-21, 0.8.5 (feedback d5b5): alternative phrases `(…)|(…)` in `query`, `query_note` for `|` between
  different words, `title_mode: phrase`; the search description points to get_card for the edition date.

- 2026-12-21, 0.8.2 (feedback d984): title search ranks an act above its amending acts; `other_banks` when the
  named banks give nothing. 0.8.4: title-only searches rerank the best 3000 hits by their cards (share of the
  act's name made of the searched words, codes and laws first, courts and acts not in force lower).

- 2026-12-21, 0.8.1: paragraph mode, BELAW, one document more than the native program (688 vs 687). Bisected
  natively by date to ≤ 31.12.1989 (native 11, ours 12): the extra one was BELAW 194599 (СМПС, 17 053 paragraphs).
  The index keeps at most 8192 paragraph starts under «/n»; longer documents go on in «/n1», «/n2»…, which were
  not read, so the whole tail was one paragraph and two neighbouring paragraphs matched together. Fixed; every
  Belarus bank and the whole base now match the native counts (2979).

## Not doing, and why

- Counts of the paragraph and document modes when a phrase finds nothing — 2300. Two more full searches; the
  document count comes free (`documents_with_all_words`), the paragraph count would need its own pass.

- A tool for the current value of a reference figure (базовая величина) — d984. Too narrow: the справка
  «Размер базовой величины в Республике Беларусь» (BELAW 112723) is found by a title search.
