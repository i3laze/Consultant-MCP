# Consultant-MCP backlog

Open items. Feedback reports that are declined get a line under "Not doing, and why".

## Open

- Fields of the cards read but not used (surveyed 2026-12-24): 99 abbreviations of codes; 123 the beginning of an edition in words; 37 the date of «с изм. от»; 27, 28 dates and
  kinds of corrections of the text (probable); 197 search phrases of the banks PSV* and PF*; 252 words of the source; 36 parties and prosecutors, 202 names (SIP); 189 links to materials
  of other banks; DT4 179 beginnings of annexes; 117, 124, 144 layout. Not explained: 22, 45, 55, 58, 88, 91 and the binary sections 0, 1, 100, 110, 191, 216, 255.
- A PDF whose table has no ruling lines may have its rows torn (PNPA 4279), and some lines with spaced letters stay so (PNPA 100682, file 2) - 642a.

- Left by the test agents of 1.6.0, for the next version:
  - budgets of regions and funds and the subsistence minimum of a region are not found by plain wording;
  - the codes of the РСФСР (УК, ГПК, ГК, КЗоТ) with a date give no `named_act`; for the КЗоТ on 1995-09-01 it is not said that editions between are missing; «закон об образовании 1992 года»
    is not led to the act of that year, its name differs from that of today;
  - exponents stand in the line («Sn = S x (1 - 0,01 x k)n», НК art. 257): find out whether the files mark them;
  - newer editions of books whose title changed its form (CMB 18210 / 18642, 16254, 150 / 6534) are not named;
  - old building rules (СП 30-102-99, СНиП 30-02-97*) come beside the new ones without a remark;
  - mode=phrase may show another paragraph than the one with the phrase; `without_only` may name the wrong filter;
  - `results` of everyday queries are mostly off the subject, school curricula crowd `by_legal_query`, side blocks are off the subject when `legal_query` is weak;
  - `termsNamed` goes through the whole dictionary, about 0.4 s a search.

- The act is right and the paragraph shown is of another article in about a quarter of new questions put in the words of the law (115-ФЗ, days of a stay without a visa: 7.1 for art. 5;
  400-ФЗ, age of a pension: art. 33 for art. 8). `see_also_article` helps in a few. The words of the rule itself are often others than those of the question.

- Morphology is an ending model (src/search/morph.ts). It joins fleeting о/е in -ок/-ек/-ец and -ем after a vowel, and in -ень (перечень / перечня);
  sixteen common nouns (день / дня, мать, пеня, брат) have their forms listed (PARADIGMS), other alternations are not joined. The native program takes its forms from a library built into it (libmorph, in vr402502.res);
  no file of the installation lists them. The native program also joins derived words
  (убыток + убыточный) and may differ by a few percent. Endings of verbs, nouns and adjectives are kept apart (samePattern),
  homographs can still be joined (ПРАВ → ПРАВАЯ, СЕМИ → СЕМЕЙ). Synonyms of the native program are not reproduced.
- Everyday words do not find the law - d303. Measured on six questions, 50 results each: for four the wanted act is not among the
  documents found at all (the КоАП has no «камера», the consumer law no «маркетплейс»), so another order cannot help and `law_hint` says what to do; for
  «размер алиментов», «отпуск без сохранения заработной платы» it is found. Related: a title of common words finds
  articles before the act itself («ФСБУ "Основные средства"», f909).
- Files of the database that are known but not used. CONSREFS.NX0 (BACK_REF): NX4 of all
  banks merged, could tell which banks link to a document. NX2 101, NX3 111, NX4 106, NX5 104: documents by the
  date their text, contents, links or files last changed. CONSVIEW.NX0: empty dictionaries of the program's views.
- Names of acts (src/index/actnames.ts): `named_act` answers only when the whole query is a name. A name inside a longer question
  («осаго штраф») is not looked for: words such as «отпуск» are names of chapters too. 540 names lead to OTN and 1,135 to STR.
- Changes of an act, decoded but not used: DT3 field 122 (LAW only). u32 id of the first edition, then events: u16 packed
  date, u8 type, u32 n, n x u32 steps between paragraph labels, ascending. Type 4 = new edition, 6 = changes took effect,
  1 = repealed, 2 = took effect, 7 = not applied, 9 = published (dictionary in LAW.KUB). The labels are the headings
  and articles touched, with the paragraphs added or removed. Not reliable enough: in the large codes it leaves out new and
  renamed articles and names unchanged ones, begins in 2014 and ends on the day of the database. `editions` with article /
  since compares the texts instead (src/index/changes.ts), 20-150 ms per edition. For an article it goes by steps of 16
  editions and looks between only where the ends differ: nothing was lost on 8 articles of ТК and 44-ФЗ; a change
  undone within one step would be. NX3 122 is an index of the journal: a page holds the lists of labels, then the
  keys, whose coding was not worked out.
- Status of a document: NX1 field 16 is finer than 56, which counts 33, 37, 38 and 61 as in force; the card has the fine code
  in its field 56. 61 = not applied: 13,001 decisions of the competition authority (PAS) that a court declared unlawful,
  14,760 acts of LAW that lost force in fact. 37 = a court decision changed or repealed in part (6,384 in SOCN). 33 = lost its
  meaning (59,159 in LAW). `search` shows the code of the card in words; 61 and 33
  count as not in force. Why a document is not in force stands in card
  field 43 ("... данное постановление отменено, дело передано ..."; nearly all repealed decisions of the courts, 387 of 452 looked at in ARB), for
  37 in the notes (3): both are shown as status_reason.
- Other fields of the cards, not used: 86, 90 and 286 name documents of other banks ("Б=ARB_Д=628569"): 86 the decisions of
  other instances in the same case, earlier and later (an overturned decision nearly always names the overturning one, shown as `overturned_by`; the rest is in `links`), 286 (PAS) the court cases about a decision; some of the banks are not installed. 72 (LAW): 53,406 defined
  terms with the acts that define them. 39 judges and 33 first-instance court, both quick to look up in NX1 (20-130 ms).
  34 and 35 (KOR, QUEST, PBI, PPN): payments and expenses. 32 authors. 75 (few banks): type of proceedings. 8 and 14
  publication, 65 kind of a form, 185 marks of the publisher. 13, 20, 30, 31, 52: service data of the publisher.
  Installed targets: 37,869 of 114,139 pairs of 286, 41,773 of 185,760 of 86 (KSOJ002). Of 193 terms sampled the paragraph of the
  definition was found by the words of the term at its start for 106; 76 were not found that way (longer or edited names).
- Fields inside the document blocks that are not read. DT4 179: place of the main
  text, probably. DT3 117 and DT4 119: layout and web addresses. DT3 124 and 144: not decoded, look like layout.
- Names of card codes. Subjects are used by `topic` (src/index/bankcodes.ts), ARB 34 and 68 are not.
  The plain part of <BANK>.KUB has the format of RUBRICATOR.CFG (count of a dictionary = low 16 bits). Byte 2 of a dictionary: 1 = one-byte codes, 2 = subjects, 3 / 4 = kinds of outgoing / incoming
  links, 5 = sets, 6 = files. Subjects by NX1 field, every code in use named: 267 and 268 = kind of control and keywords
  of competition authority cases (PAS, RGSS, PFGXLIV, PFSVR), 29 = accounts (KOR, PBI, PPN, PPS, QUEST; other subjects in
  MED, STR, OTN, INT), 62 = operations (KOR), 61 = reference lists of LAW, 49 = contracts (PPS). ARB: 34 = court
  instance, 68 = commercial or general jurisdiction. The zip after it is closed with a password and stays closed.
- Rubrics (src/index/rubricator.ts): the codes of fields 193, 196, 210, 211 and 269 stand in the card and in NX1, those
  of field 73 only in NX1. Every code of field 73 is named (127 banks of 132; IVRD, KGL, ORNN, PRSOJ and PRSSP have
  none); on ACN the index and the cards agree on field 193 for all documents.
- Card layouts: act (date 6; Belarus authority 4, federal 84), practice = court decisions and BEARB (kind 4,
  numbers 5, date 10, publication 14, court/author 64, first instance 33/66, judges 39, digest 256..266),
  material (date 12, author 64).
- Chats that load tools on demand (Claude through the remote-devices bridge, ChatGPT Desktop) may answer a legal
  question by web search: the bridge appears not to pass the server instructions. A line in the user's profile
  preferences ("legal questions: Consultant-MCP first") is the reliable fix.
- CI: `.github/workflows/ci.yml` (build + unit tests; database tests skip without a database).

## Not doing, and why

- Rates of a table with its cells out of place when the count of years and values differs: only a warning, never a guess of the rows.
- A note at a table that has its years as rows in one column and the rates in the next (MOB 442330): the order is whole, the pairs can be counted.
- An act that lacks two or more words of `legal_query`, amounts apart: `with_fewer_words` leaves out one at a time, `acts_note` says that the act may be missing.
- Only acts in force when `banks` is given as STR - iteration 9. The description says that chosen banks are searched as they are.
- The number of a contract that is also that of a real bill («договор N 639663-8») - iteration 9. The bill is shown apart, the other results stay.
- «Дрон» as «беспилотное воздушное судно» in `words_in_law`: no act says so; `of` marks the definition as one of a guide, the wording is for `legal_query`.
- Articles of laws whose headings are close to an everyday question (`articles_to_check`, NX3 field 243) - d4de. Built and taken out before the
  release: on 27 questions of an agent the right article was in 4 of 10 lists, in 1 of 4 with stricter rules. Questions close to the
  wording of the law gave 9 of 10, but those the search answers anyway. Field 243 is the word index of the contents headings,
  laid out as the text index; a position is (place << 5) | level of the heading.
- «Гражданин» with «граждан», «ребенок» with «дети» - 179c. Different stems; name both with |.
- A ruling that passed the complaint on but is titled as a refusal (ARB 890297) - 179c. The title is an error of the database.
- The role word in `party` for cases without recorded participants - 179c. The description says that not every case has them.
- A person who is no judge among the judges of a card, a woman judge written as a man, a decision under the title of another - 91c2. Errors of the
  database; `judges_note` warns when there are more names than a usual bench.
- The court area of a magistrate - 91c2. The database has the office only; `first_court_note` says so.
- «29н» below the orders of other ministries with the same words in their names, ПП 354 below the act that applies it - 8868. Both are on the first page.
- `act_hint` for the acts beyond the page, a section of a code whose name leads to another of its parts («НК РФ раздел VI») - 8868. The note names the reason.
- A shorter `word_forms` - 6511. It shows what was searched.
- An overturned decision whose card has no status, only a note of the editors (SOCN 1815156); an overturning act overturned itself - d016. One case
  each; errors or delays of the database, and the notes are shown in the card.
- A sign that a question is not a legal one, by-laws named in `law_hint` - 18ae. Nothing tells the one, and the others were beside the point in 7 of 20.
- «РСВ» and other abbreviations of forms, the year of a question in `similar_questions` - 18ae. No list of such abbreviations is in the database; date_from does the second.
- `named_act` for «п. 40 Правил 354», «приказ 29н», «Пленум ВС 7 от 24.03.2016» - 6375. The list of names does not have them; number and title find the acts.
- Rows of tables glued to the cell before them, points of a resolution and of its annexes under one number in `editions` - 0db4. The text has no marks of
  rows; `article: "приложение 2"` tells the annexes apart.
- The name of an act inside a longer question for `named_act` - dfed. Too many names are everyday words.
- A spelling suggested for a mistyped word - 3046. `without_word` names the word in the way.
- Less noise in the results of everyday questions - dfed. `similar_questions` and `law_hint` are the answer to them.
- `named_act` for repealed acts without a date or a subject (КЗоТ, ПБУ 6/01, an old СанПиН) - 3046; iteration 2, acts. The list of names does not hold them; a title or number search finds them with their status.
- Two editions of the classifier with other words for one thing, or rubrics that lost force - iteration 2, courts. Each bank keeps the wording of its years; the near rubrics in the error help.
- The main law before the amending ones for `number: "44-ФЗ"` - iteration 2, acts. The search sorts by date; the number as a query gives `named_act`.
- Bare numbers below a thousand in words for `find` ("500") - iteration 2, acts. Too many false finds; "500 рублей" is found in words.
- Numbers of a PDF in a colour close to white - iteration 2, files. White letters on dark ground are common and the ground is not known.
- The border between the months of the calendars of 2026 and 2027 as PDF - iteration 2, files. Their DOCX beside it has it.
- Each margin comment of a form at the very row its arrow points to - iteration 2, files. Arrows are not read; the order down the page is kept.
- «amended» for an article to which only a new part was added, links to it as a whole - iteration 2, papers. The part may be about the very case; the note says «any part».
- XLS numbers rounded as the cell shows them - iteration 2, files. The exact value does no harm.
- A series of equal regulations of regional offices folded into one line of `links` - iteration 3, company. `from_banks` and dates narrow it; the titles do differ.
- The order of terms in `vocabulary` for «конфликт интересов» - iteration 3, company. The order is that of the list; the term is in the answer.
- The day from which a new form is applied beside `next_edition` (6-НДФЛ for 2027) - iteration 3, books. It stands in the amending act in free words.
- Fewer results, or titles of results among `similar_questions`, for a sentence in everyday words - iteration 3, citizen. When the words stand far apart cannot be
  told from a good answer by their distance alone; `similar_questions` stand before the results.
- The norms in force a consultation rests on beside each `similar_questions` - iteration 3, citizen. `links` direction=outgoing gives them; the changed ones are shown.
- Several numbers in one `read what=article` - iteration 4, work. `fragments` takes several places, a list of references gives their paragraphs.
- The whole row of a table in `find` - iteration 4, work. The files have no marks of rows; `context` counts paragraphs with text and goes up to 20.
- The number of every paragraph in `read what=text` - iteration 4, work; f386. They would lengthen every answer: every tenth has it.
- The plain form Н-1 before Н-1Е, «акт Н-1 форма» - iteration 4, work. All of them are listed.
- Links to a chapter heading of an act without articles counted with its points - iteration 4, changes. Points are cited by themselves; `counted` says so.
- A rule within the text that ends with a year («в 2026 - 2027 гг.») among the changes to come - iteration 4, changes. `dated_in_text` names the article.
- A treaty before its protocols, ratification laws and decrees in a search by title - iteration 4, finding. `kind` narrows it; `named_act` gives the treaty by its full name.
- «садик» without the surname Садиков, number «1» without annexes numbered 1 - iteration 4, finding. The words and numbers of the files are searched as they are.
- `forms` for a refund for a children's club, or for the title of a treaty - iteration 4, finding. `forms_note` tells to check that the form fits.
- `similar_questions` when only consultations are searched - iteration 4, finding. The results are the consultations then.
- Folded copies counted in `limit` - iteration 3, court. `showing` and the offset go by documents, or the next page would repeat some.
- A mark on a consultation when only another part of the article it links to has changed, or when it names an article without a link - 6511. Built in
  1.5.0 for the linked paragraph and for an article linked as a whole (23 of 33 changed ones among 150 answers); the rest would mark too much.
- A general reminder that consultations grow old (`old_answers`) - 18ae: it came with every search and said nothing of the answer at hand.
- Fewer distant documents among the results for a question in everyday words - 8598. The useful answers stand in `similar_questions`.
- Suggesting the right spelling of a mistyped word - 8598, 76f6. The search names the word that no document has.
- Thick old books before short answers among the ordinary results - iteration 8. `similar_questions` and `by_legal_query` stand apart from them.
- A claim form of 2013 among `forms` for a consumer - iteration 8. The database keeps it as in force; its date is shown.
- A mark on a plenum ruling almost all points of which are repealed (VAS N 42) - iteration 8. Repealed points are marked where they are read.
- The date and the words of a question left out of the search by words once an act or a case is recognised, codes first when the words of `legal_query` stand far apart
  («задержка рейса») - iteration 8. The act is in `named_act`; the other order made good answers worse.
- A card that differs from the text of the document - 1863. The summary is written by the editors of the database.
- Forms of another word such as РУЛЕТ for «рулём», КРОВЬ for «кровли» - 1863, d19f. An ending model cannot tell them; they add little.
- A change of punctuation alone in `editions` - 041c. It is left out on purpose.
- A shorter `per_bank` - d19f. It shows where the practice is.
- Amending acts left out by `in_force` - 282c. The database holds many of them to be in force, and they are what "who changed it" looks for.
- `dispute` rubrics in a better order, reading only the reasons or the operative part - acb9. A narrower `dispute` does the first; the text has no
  reliable marks for the second.
- Condition of one paragraph across a list and its heading (ст. 128 ТК) - cc22. mode=document finds it.
- What is in the way of a question of nine and more words - cc22. Leaving out one word at a time finds nothing there; `law_hint` says what to do.
- Counts per alternative, the day a tax form applies from, a link to the amending act in `editions` - 282c, 217a. The act is found by its number.
- A party that is claimant and defendant at once, a title that contradicts the text - f909, f428. Errors of the database.
- `outcome` of another claim of the same case - f428. The classifier marks the case, not the claim; the description says so.
- The drawing of a form among the changes of an order - f909. Nothing marks it off from the text; `article` or a later `since` narrows the answer.
- Limits of a past year in a chronicle under a fresh date - f909. The date is that of the document; the paragraph names the year.
- The term «субъект персональных данных» - 7a12. The dictionary of the editors does not have it, and the answer says it is incomplete.
- A brief list without snippets - e874, c081, 297d. The large answers were asked for with limit=30..40; `card` with `items`
  compares cases.
- Another order of forms by the party and the action in the title - 297d. One case, and a more exact title found the form.
- A condition that leaves out an outcome - c081. Every result shows its outcomes, all of them.
- The warning about an old database only once - e874, a4d1, 1420, 2b03, 55fb. The server cannot tell one chat from another;
  it is one short line now.
- A digest that names the wrong outcome or swaps the parties - 1420. Errors of the database; the description of search warns.
- A fine apart from a warning in `outcome`, the sum of a fine - 2b03. The classifier has no such rubrics.
- Staged entry into force and rulings of the Constitutional Court in the changes of an act - 55fb. They stand in the text and
  in the editors' notes; read finds them there.
- Newer consultations before old books in a search by account - 6d33. sort=date or banks=KOR does it.
- The reasoning of УФАС instead of the quoted statute in the snippet - 2b03. Nothing in the data marks the reasoning.

- Reading a decision from its end - 94c0, e34a. The end is boilerplate: in the decisions compared the reasoning stands in
  the middle, and the last 2,500 characters repeat the limits of cassation and the operative part. «Выводы суда» of the
  card is in nearly every court decision (about 440 characters); what it leaves out is found with `read what=find`.
- Links to paragraphs in `read what=text` - f386. They would lengthen every answer; `find` and `article` give them.
- A mark that a letter rests on a repealed act - f386. No field of the card tells it.
- Showing only rubrics whose own name holds all the words of `dispute` - 94c0. Tried: «поставка неустойка» then gave only
  a leasing category. The example in the description was replaced instead.
- Counts of the paragraph and document modes when a phrase finds nothing - 2300. Two more full searches; the
  document count comes free (`documents_with_all_words`), the paragraph count would need its own pass.
- A tool for the current value of a reference figure (базовая величина) - d984. Too narrow: the справка
  «Размер базовой величины в Республике Беларусь» (BELAW 112723) is found by a title search.
- Server instructions as a fix for deferred tools - 8d13, 17f4. The server sends them; the client bridge drops them.
- A wrong or incomplete `outcome` of a ruling - aa46 (ARB 880774, 898248). The classifier of the database says so; the
  description of search tells to check in the text.
- The outcome in the snippet - aa46, 6e50. The snippet shows the place of the words; `outcome` and the card tell how it ended.
- The day an act expires in `search` - f038. It stands in the text («действует до»); no field of the card is known to hold it.
- Alternatives in `read what=find` - 6e50. Two calls do it; the substrings of one call narrow the search together.
- Keeping «выплатить» apart from ВЫПЛАТУ, «шумят» from ШУМУ - 76ea. In legal texts the verb and the noun are nearly always about
  the same thing; the operator finds the extra forms useful.
- `norms_changed_since` for a consultation whose link leads to another article than the changed one (KGL 51222) and for rulings of the Constitutional Court on its norms - 99f4.
  The mark compares the texts of the linked paragraphs; without a link to the changed place there is nothing to compare.
- «алименты» without quotes taking the exact rubric in `dispute` - b451. The quotes do it, and the description says so.
- Numbers of XLS as the format of the cell rounds them, the name of the sheet in the header - 3aee. The value is exact as it is, and the text names the sheets when there are several.
- The change of point 14 of the fire rules told in one way with and without `article` - f215. Three points became one; both answers are true, and the texts of the points are shown.
- One day of difference between «до 1 января 2027 года включительно» and the end of the edition - 5764. Both come from the database as they are.
- A cut of `similar_questions` by closeness - 5764. The irrelevant ones have the same rare words as the good ones; the titles show what they are about.
- `authority` for the rulings of the bank ARB, «новое рассмотрение» missing in an `outcome` - 358f. The database does not record them.
- The folder of the database in the answers over all banks - 358f. With two databases it tells which one was searched.
- A mark that a commentary quotes a norm replaced before it was published (PBI 371189) - 5764. Nothing links its words to an older edition.
- Later decisions of the same case in the card - iteration 1, courts. The number of the case has to be looked up in every bank of the courts: over a minute for the first card. `search` by `number` gives them.
- The name of the governing act in `law_hint` - iteration 1, forms. It would have to be guessed from the links of the similar answers, which may be about something else.
- `known_as` for more questions - iteration 1, acts. It has the names the editors recorded, no others.
- Rows of a table without ruling lines that goes on from the page before (PNPA 110739, 38884) - iteration 1, files. Taking the ends of the upright lines for the edge of the row spoilt invoices.
- The names of the lines of a form printed as a picture (FKRNK 236, 293) - iteration 1, files. They are not in the file as text; the note says so and asks for the link.
- A memory of recent searches - review, 2026-12-25. Only the very same words would hit it; the questions of a chat on one subject are refined, with other words each time.
- A `legal_query` of many words that loses the governing act (the debt on alimony, СК ст. 113) - check of 2026-12-25. Every word is required; `acts_note` warns and `with_fewer_words` stands for it.
- More than four search threads - review, 2026-12-25. Eight took 39 s where four took 41 s, seven searches over all banks, measured twice in turns.
