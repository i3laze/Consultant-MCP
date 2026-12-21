# Consultant-MCP: what changed, newest first

The `whats_new` tool reads this file from disk. A section starts with `## <version> (<YYYY-MM-DD>)`;
write what a chat using the server would notice, not how it was built.

---

## 0.10.0 (2026-12-21)

- `feedback` now sends reports to GitHub by default: step 2 returns `link`, a ready markdown link that opens
  a new public issue in https://github.com/i3laze/Consultant-MCP with the report filled in. Give it to the
  user: they check the text and press "Create". Nothing is sent before that. The report names databases by
  country, not by folder. A report too long for the link comes back whole in `report`, to paste.
- Step 1 says where reports go (`reports_go_to` or `reports_are_saved_in`) and gives the matching `how`.
- An installation can keep reports as local files: `"feedback": "local"` in `~/.consultant-mcp.json`
  (or a configured feedback folder). `append_to` works only there.
- `set_base_path` keeps the other settings of `~/.consultant-mcp.json` when it saves a path.

## 0.9.3 (2026-12-21)

- The descriptions of `search` and `list_banks` now open with when to use this server: the ConsultantPlus
  database on this computer (its country named) comes first, before web search, for any question on law,
  fines, taxes or court practice. With several databases they also say how to pick Belarus. A plain question
  such as «Какие штрафы за одиночные пикеты?» went to web search before, because only the server
  instructions said so and not every client shows them.

## 0.9.2 (2026-12-21)

- Court decisions have correct requisites: `kind` is the type of decision (Постановление, Определение),
  `authority` the court, `date` the date of the decision, `number` the case numbers. Before, `kind` held the
  case numbers, `authority` the word «Постановление» and the date was empty.
- `case_summary` also names the judges and the first-instance court with the date of its decision; it now
  comes with cassation rulings too (KSOJ), not only with arbitration decisions that carry a full digest.
- Search in court practice (ACN, APV, KSOJ...) and in Belarus articles (BEARB): results carry their date,
  `sort: "date"` and `date_from` / `date_to` work, and so do `kind` and `authority` (the court or author).
- Federal acts name their authority (Росстат, Правительство РФ); federal reference material (Готовые решения,
  Последние изменения) has its date and no longer shows a date as a topic or a publication.

## 0.9.1 (2026-12-21)

- `get_card` of a federal court decision (arbitration and cassation courts) now returns `case_summary`: the
  database's own digest of the case. It lists the parties with their roles and ИНН, then sections: Предмет
  спора, Обстоятельства спора, Доводы истца, Доводы ответчика, Решения нижестоящих судов, Решение суда,
  Выводы суда, Доказательства, Сумма иска. Enough to choose and summarize decisions without reading each one.

## 0.9.0 (2026-12-21)

- Databases are chosen by country. `list_banks` gives each database a `country` (Беларусь / Россия);
  `search` takes `database: "Беларусь"` (also РБ, белорусский) or `"Россия"` (РФ). Without it, the federal
  database is searched when one is installed. The server's own instructions now say which one to use:
  with one database, any legal question goes to it; with several, Belarus is searched when the user names it.
- Federal court practice (ACN, APV, KSOJ005 and the like) now has complete cards: title, date, number and
  court. Before, many of these documents came back with an empty title.

## 0.8.9 (2026-12-21)

- A word written alone now also finds its forms with a fleeting vowel: «убыток» finds «убытков», «убытка»;
  «сделок» finds «сделка»; «продавец» finds «продавцом»; «владелец» — «владельца»; «заем» — «займа».
  Covered: -ок/-ек/-ец and -ем after a vowel. Other changing stems (день / дня) still need both forms with `|`.
  Checked against the program: «сделок» 36487 documents here, 36497 there.

## 0.8.8 (2026-12-21)

- A search that finds nothing because the words are not in the asked order, distance or paragraph now shows
  `closest`: the best 3 documents that hold all the words anywhere, each with a snippet and link. No second
  search needed.
- A title plus a query that find nothing together report `title_matches`: how many documents the title alone
  matched, so you can tell which part filtered everything out.
- Every result row carries `edition_from` (the date this edition took effect) and `not_in_force: true` for an
  act that is repealed or not yet in force. Do not cite such an act as current law.
- Document links open one at a time: clicking two links in a row no longer starts a second copy of the program;
  the same link clicked twice within 3 seconds opens once.

## 0.8.7 (2026-12-21)

- `query` and `title` accept double quotes, as in the program itself: the quoted words must stand together,
  in order (`"организации или проведения" массовых`); the other words may be anywhere. «Ёлочки» work too,
  and quotes around alternatives `"(…)|(…)"` are fine. The snippet shows the place where the phrase stands.
- When a phrase, near or paragraph search (or a quoted part) finds nothing, `documents_with_all_words` says
  how many documents hold all the words anywhere: then a word differs or one is missing in between
  («организации **или** проведения»). This count costs no extra search.
- `read_article` returns `link`, a ready citation such as
  `[Кодекс Республики Беларусь об административных правонарушениях, Статья 24.23](…)`. The descriptions of
  `search`, `read_article`, `read_fragments` and `read_document` now say to cite acts to the user with the link.

## 0.8.6 (2026-12-21)

- Search is 2–4 times faster with the same results: paragraph mode about 0.4–0.8 s instead of 2–3 s
  on the Belarus base, document mode and title search about twice as fast. Word positions and paragraph
  starts are now read only for documents that pass every condition, and snippets stop decoding a
  document once they are found.
- A database update is noticed within about 1.5 s instead of on the very next call.
- While an update is being installed (database files written in the last 90 s), `warning` in `search`
  and `list_banks` says so, and a call that fails on a half-written file answers "being updated,
  call again in a minute or two" instead of a read error.
- `list_banks` counts documents the way the program's own statistics do, without hidden service
  documents (BELAW 217 465 instead of 218 731).
- After start and after every finished update the server prepares the indexes in the background,
  so the first search no longer waits for them.

## 0.8.5 (2026-12-21)

- `query` accepts alternative phrases in parentheses: `пикетирование (одним гражданином)|(группой граждан)`
  searches both phrases and merges the results; the answer lists them in `alternatives` and marks each
  `word_forms` entry with its `alternative`. Up to 16 alternatives.
- `|` still joins forms of one word. When it joins different words («гражданином|одним»), the answer carries
  `query_note` explaining how the query was read and how to write alternative phrases.
- `title_mode: phrase` takes the title words as a phrase: «базовой величины» no longer matches «базовой
  арендной величины».
- The `search` description says where to get the date an edition took effect: `get_card` (`edition_from`).

## 0.8.4 (2026-12-21)

- `search` by `title` alone puts the act itself first: «гражданский кодекс», «трудовой кодекс», «налоговый
  кодекс», «о защите прав потребителей», «о массовых мероприятиях» now give the code or law first, not the
  articles, letters, answers and court rulings that mention it. Ranking looks at how much of the act's name the
  searched words make, prefers codes and laws, lowers court documents and acts no longer in force.

## 0.8.3 (2026-12-21)

- `search` answers `current_as_of`: the date the searched database is current as of. `list_banks` gives it per
  database as well.
- A database older than 70 days carries `warning` in `search` and `list_banks`: acts adopted or changed since then
  are missing. Pass it on to the user once, with the advice to install the ConsultantPlus update.

## 0.8.2 (2026-12-21)

- `search` by `title` puts an act above the acts that amend it: «о массовых мероприятиях» with `kind: закон`
  now gives Закон 114-З first, not the «О внесении изменений…» laws. A title that asks for amendments
  (изменени*, дополнени*, внесени*) keeps them on top. A word repeated in a title no longer raises its rank.
- `search` with `banks` that finds nothing answers `other_banks`: how many documents the other banks of the same
  database hold for the same query (empty when none), so a too narrow bank list shows at once.

## 0.8.1 (2026-12-21)

- `search` with `mode: paragraph` no longer joins neighbouring paragraphs near the end of very long documents
  (over 8192 paragraphs): the counts now match the ConsultantPlus program for the whole Belarus base. Paragraph
  searches are also a little faster.

## 0.8.0 (2026-12-21)

- `search` now finds the other forms of a Russian word by default: "возмещение убытков" also matches
  "возмещения убытков", "возмещению убытков"... A simple ending model, not a dictionary: stems that change
  (убыток / убытков) still need `|`. A group joined with `|` is searched exactly as written; `morphology: false`
  makes every word exact. `word_forms` shows the forms that were searched.

## 0.7.1 (2026-12-21)

- `get_editions`: the per-edition field `in_force` is renamed `in_force_on_date`: it is counted on `on_date`,
  while `place` (current / superseded / future) is counted on today.

## 0.7.0 (2026-12-21)

- `search` `in_force: true` leaves out repealed acts and acts not yet in force; documents without a legal status
  (court practice, commentary) are kept.
- `search` `fragments: 2..5` adds `more_fragments`: further matching paragraphs of each document, each with its link.

## 0.6.0 (2026-12-21)

- `get_outline`: table of contents of an act (parts, sections, chapters, §, articles) with paragraph indexes.
- `read_article`: one article (or chapter, section, §) by its number, with paragraph indexes in brackets.
- `read_fragments`: paragraphs around several places of one or several documents in one call.
- Cards: an unset date is `null` instead of 1910-08-01; a joint act lists all its dates in `dates`.

## 0.5.0 (2026-12-21)

- `get_links`: documents connected by the links of the database. `direction: "incoming"` finds who refers to a
  document (court practice, commentary, later acts) and names its most cited paragraphs; `"outgoing"` lists what
  it refers to. `paragraph` narrows either direction to one paragraph, e.g. an article.
- `get_editions`: every edition of an act with its validity period and the edition in force on a date.
- `list_banks` gives each bank its human title.

## 0.4.0 (2026-12-21)

- Document links are now `http://127.0.0.1:<port>/<BANK>/<id>[/<label>]`: chat clients did not show links in the
  program's own protocol as clickable. Opening the link opens the document in the running ConsultantPlus program.
  Every document named in an answer must be such a link.
- `list_banks` lists only usable banks; `search` no longer reports skipped banks or other databases.
  Answers carry no file-state diagnostics.

## 0.3.0 (2026-12-21)

- Links that open a document in the ConsultantPlus program installed on this computer: `search` results and
  `get_card` carry `link` (a ready markdown link with the document title), `read_document` and
  `find_in_document` carry `url`. A link from a search hit or a found paragraph opens the document at that
  paragraph. Cite documents in answers with these links, unchanged.
- No link is given when the program is not registered in Windows for that database folder
  (run `cons.exe /reg` in it once).

## 0.2.0 (2026-12-21)

- `feedback`: a chat files a report about how the server served it. Called without `content` it returns the
  template, the server version and the list of existing tools; called with `topic` and `content` it saves the
  report and names the file.
- `whats_new`: this changelog, optionally only the versions after `since_version`.
- `list_banks` and `search` answers carry `server_version`. `list_banks` now returns
  `{ server_version, databases: [...] }` instead of a bare list.
- `search` has `mode: "paragraph"`: all words in one paragraph, as the native program counts paragraphs
  (a table or a multi-line heading is one paragraph; words 200 or more apart do not match).
- Text search takes updates into account: documents added or changed by an update are searched through the
  update index, so results no longer lag behind the installed update.
- `get_card` and search results no longer fail on documents whose card holds a field over 64 KB
  (for example BELAW 86497).

## 0.1.0 (2026-12-20)

- First version: `list_banks`, `set_base_path`, `get_card`, `read_document`, `find_in_document`, `search`
  (text, title and requisites), `expand_word`, `list_values`.
