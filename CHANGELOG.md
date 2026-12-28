# Consultant-MCP: what changed, newest first

The `feedback` tool (`action=whats_new`) reads this file from disk. A section starts with `## <version> (<YYYY-MM-DD>)`;
write only significant changes, as a chat using the server would notice them, not how they were built.

---

## 1.7.0 (2026-12-28)

- **A new version is offered in the chat.** Once a week, in the background of a call, the server asks GitHub for the number of the latest release. When it is newer, one answer a week asks the chat to offer the update after answering the question; nothing is downloaded, and the update is made only after the user's yes. `databases` and `feedback action=whats_new` show `new_version` at any time. No question, database or installed version is sent. Off: `node dist/cli.js setup --update-check off`.

## 1.6.1 (2026-12-28)

- An idle server hardly touches the disk: an update of the database is looked for every 5 minutes by one file of each bank (54 system calls a minute instead of 9,400). A search still looks at all the files, so nothing changes right after an update.

## 1.6.0 (2026-12-26)

- `legal_query` in `search`: the same question in the words an act would use («правила полетов дронов» → «беспилотное воздушное судно разрешение использование воздушного пространства»).
  Both wordings are searched in one call: the words of the user everywhere, those of the law in the acts in force, whose results come apart in `by_legal_query`: the act or article called by these words first, with that very article as the paragraph;
  laws and decrees above orders, orders for one agency or trade, letters and rulings below the general rules, no calendars or digests. The paragraph shown is the one where most of the words stand together; `see_also_article` names another article of the act that is called by them.
  Standards and building rules (ГОСТ, СП, СНиП) are searched too: among the acts when the words are about building, otherwise the best two come apart in `standards`. `acts_note` says when the first acts do not seem to be on the subject
  or the query is a word or two, or when consultations on similar questions rest on other acts; `with_fewer_words` then has the acts that lack an amount or one of its words (the law on silence in Moscow region does not say «ночное время»). Given alone, `legal_query` searches the acts in force only.
  Acts of Moscow, its region and Saint Petersburg are searched too when the region is named («в Подмосковье», «в Питере»); `searched` says what was. A list of references in it is checked one by one.
  `law_hint` asks for `legal_query` when no rule in force is among the first results, also for a question of one or two words («алименты», «НДС ставка»).
- `acts_cited`: the acts in force that consultations on similar questions refer to, with links to the very articles. It does not depend on the wording of `legal_query`: «увольнение» for a question about leaving in the trial period
  still leads to article 71 of the Labour Code. The acts whose articles say most of the question go first. It is a second opinion: a consultation may be about something else.
  When the act found is one of them and an article they refer to has more of the question than the one shown, `see_also_article` names it.
- Each act in `by_legal_query` has `article`, the heading of the article its paragraph stands in: the right act with a wrong article is seen at once.
- When `query` and `legal_query` name different regions, the acts of both are searched and `searched` warns of it; those of the region in `query` go first.
- An act that lost its force is recognised by its name too («СП 2.4.3648-20», «закон о милиции», «КЗоТ ст 33»): `named_act` has `lost_force` with the reason, and `ended_by` with the act that repealed it, as a rule the one that took its place.
- «командировка | аванс» with spaces round the bar finds documents with either word, also inside parentheses; «выплата|выплаты» without them still joins forms of one word.
- `words_in_law`: what an act in force means by an everyday word of the query («дрон», «майнинг», «спам»), from the dictionary of terms; laws and decrees first, and `of` marks a definition of another document.
- The number of a case as the query finds the case, however it is written («А41-74275/24», «решение по делу А60-6293/2023», «49-КГ21-1-К6», «Ф05-6972/2019», «305-ES19-16064», a УИД); among other words it brings
  the documents of the case in `case`, several numbers in `cases`. `case_note` says that a case is not in the database. A number without its ending («5-КГ23-12» for «5-КГ23-12-К2») finds the case with a `remark`,
  «305-ЭС19-16942(2)» gives that very ruling first; «33-1234/2022», «88-26577/2022» and «20АП-4646/2023» are understood, with a note that every region has such a number.
- A bill by its number («принят ли законопроект 818636-8»): `bill` with its card and passport, `stage` tells its fate (rejected, signed), `adopted_as` the law it became; `bill_note` says that the database has no such bill.
- `named_act` for a past day («ГК 395 на 1 мая 2015») names the edition of that day, `edition_on_the_date`; for a year («ст. 164 НК РФ редакция 2015») it says how to get it.
  «В редакции от 28.06.2014» and «в редакции Федерального закона от …» name the text with those amendments: `edition_with_the_change` is the first one in which the article asked for was changed by that act, which may be months later
  (ст. 224 НК, 176-ФЗ of July 2024: from 1 January 2025), `editions_of_that_date` those that bear the date. When the law named did not change the article, the note says which one did that day, and gives `edition_with_another_change`; «в редакции закона N 90-ФЗ» needs no date.
  An article that was not in the act yet is said to be missing, with the law that added it. Also a month («в марте 2019», with `edition_at_the_end_of_the_month` when the article changed within it), a day to come («на 01.05.2027»), «в первоначальной редакции»; a day that does not exist or on which there was no act yet is said to be so.
  An act issued for every year is named for the year asked: «закон о федеральном бюджете на 2025 год»; «закон о занятости 1991 года» is the act of that year, not its successor (`act_of_today`).
  When parts of an edition took effect later than its first day, `named_act` and `editions` say so.
- An article after the number of a law is found («ФЗ от 27.07.2006 N 152-ФЗ ст. 9 ч. 4»), and a decree without its date when the other words tell which one («постановление Правительства РФ 354 коммунальные услуги»).
- «постановление Конституционного Суда 41-П» lists the rulings of all years with that number; with the year or the subject it finds the one.
- `authority` understands the names people use: «Правительство Московской области» (the database writes «обл.»), «ЦБ РФ», «Мосгордума», «Соцфонд», «Минфин РФ»; a name nobody has always brings `authority_note` with those like it.
  `vocabulary` without `bank` looks for authorities and kinds in the bank of the acts.
- Formulas and signs that are pictures in the database are written out where they stand («P_i = (V_i + (S_i × (V^д - ∑ V_i))/S^{об}) × T^Т»), with a note `formulas` on how to read them: before, they were missing without a trace.
  `{рисунок}` marks a picture that cannot be read as text, as a rule a scan or a drawing.
- «УК РСФСР на 1 января 1995 года», «ГПК РСФСР ст. 50», «КЗоТ на 01.09.1995»: `named_act` has the code in the edition of that day, and says when an amendment before it may be missing in the database. «Закон об образовании 1992 года» is the act of that year.
- «бюджет Московской области на 2026 год», «бюджет ФОМС», «прожиточный минимум в Москве»: `named_act` is the act of that year, for the federal funds and for Moscow, Saint Petersburg and their regions.
- Building rules numbered before 2010 (СНиП 30-02-97*, СП 30-102-99) have `newer_rules`, the СП made of them, or `old_rules`, a remark to look for one.
- A question about Belarus with the database of Russia only, or one in English, is told so (`scope_note`).
- `amends_other_acts` marks an act that only amends others: its amounts are those of its day.
- `read what=find` understands «a|b», quotes and *; before, they silently gave nothing.
- «115-ФЗ ст. 13.3», «7-ФЗ ст. 15»: of the laws with this number those that have the article, and have it in force; «424-ФЗ» finds the law that is no mere amendment.
- «Какая сейчас ключевая ставка», «ставка ЦБ на 15.03.2022»: the table of the rate, kept up to date, is in `acts_by_title`.
- `authority_note` no longer offers names of persons for a ministry and sends to the bank QUEST for its letters; a `dispute` that is only the name of a whole section has a `note`.
- `read what=text` has the number of every tenth paragraph; `editions` says when the act was not in force yet on the day, when the database lacks its editions of that time, and when it has one edition only.
- Tables with a value for every year whose cells the database keeps away from their rows (rates of the transport tax of Moscow): a note `TABLE` before them has the rows put back together, or says that it cannot be told.
- `drafts_note`: how many drafts have the words of a question about a ban or a change, or those of its `legal_query`. `stage` says when work on a draft was given up.
- «апелляция общей юрисдикции» and «суды общей юрисдикции» no longer bring commercial cases of Moscow and Sverdlovsk region, nor the same decision twice;
  «арбитражная апелляция» no longer brings those of the Moscow city and regional courts.
- `links`: `earlier_editions` also names editions that have documents of their own, not only those with more documents, and finds a part that has been worded anew since (`found_by_wording`).
- Of several editions of one book the results show the newest, with the others in `older_editions`: before, the editions of three tax books took 11 places of 15.
  `newer_edition` names a newer one that is not among the results, also when its title is written otherwise («под ред.» / «отв. ред.», a first edition without a number).
- When the query is the name of an act or its article («ст 81 ТК РФ»), 5 documents that mention it come beside it unless `limit` asks for more: the answer is half as long.
- «Самокат» no longer finds «самки».
- Laws on budgets and on their fulfilment no longer stand first in a search about something else, and drafts stand below the acts with the same words unless the query asks for a draft or `banks` is given.

## 1.5.0 (2026-12-24)

- `named_act`: a query or title that is what people call an act or an article («ПДД», «ТК ЕАЭС», «44-ФЗ», «ст 81 ТК РФ», «491») brings
  that very act in the edition in force, with the paragraph of the article. 56 thousand such names come with the database. Also short names
  («ГК РФ», «КоАП», «УСН», «аренда»), an article of a law by its name («статья 99 закона об исполнительном производстве») and an article
  whose point is not in the list («п. 2 ст. 1064 ГК РФ», with a note). In any order («НК РФ глава 26.2», «КоАП 20.1», «ст 105 ч 2 УК»), and
  acts by number and date («Постановление Пленума Верховного Суда РФ от 08.11.2022 N 31»; when several in force have the number, `acts` lists them),
  a law among other words («закупка у единственного поставщика 44-ФЗ»), chapters and sections of every part of the ГК and НК, notes («примечание к ст. 158 УК РФ»),
  points of the ПДД («п. 12.4 ПДД»), chapters with Roman numbers («глава 3 закона о защите прав потребителей»), sections («раздел III ГК РФ»), and an article of a code with the
  subject after it («ст 333 ГК РФ уменьшение неустойки»), points of decrees and rulings («п. 148 ПП 354», «п. 38 Пленума 25»), the name and the number together
  («закон о банкротстве 127-ФЗ ст. 213.4 п. 4»), laws of Moscow, its region and Saint Petersburg («КоАП Москвы ст. 8.25»). A year or a sum in the
  query does not hide the act («закон о рекламе 2027»); annexes («приложение 2 к ПП 354»), subpoints («пп. "б" п. 34 ПП 354»), §, notes by number, sections of the ПДД and points such as 42(1) are found, a repealed point is marked,
  of several laws or rulings with one number the one the other words are about is taken («ст. 24 закона 35-ФЗ о противодействии терроризму», «п. 17 Пленума 58 об ОСАГО»), repealed ones with their status, and with a full date no act of another number,
  and a point of a decree says whose it is, the decree's own one before that of the rules it approves. The part asked for is found in the article, or the note says the article has none.
- `judge` and `first_court` in `search`: court decisions by the judge who made them and by the court where the case began, together with
  `dispute`, `outcome` and the rest; `vocabulary` lists both. Several judges = all of them in one bench; a court is found under the name people
  give it («Арбитражный суд города Москвы», «Перовский районный суд г. Москвы»); when nothing is recorded under a name, `nearest_names` lists the names like it
  or says that judges known one by one never sat together. Surnames in any case («судьи Осинова», «Дубравы Д.И.») and short names of courts («АСГМ», «СПб и ЛО») are understood.
- `known_as` in `search`: documents the editors of the database call by an everyday name («время тишины», «прожиточный минимум», «код вычета», «районный коэффициент»).
- `next_edition` on an act, in the search, the card, the text and `named_act`: the edition that takes over on a known day within a year, for questions about the time after it.
- `forms` in `search`: a request to draw up a paper («образец договора подряда», «подготовить доверенность», «бланк приказа об увольнении») brings up to five
  ready forms in force, the paper itself before its annexes, with links to the form and to its file (RTF, DOCX, XLS) when it has one.
  The name of a paper with its subject is enough («приказ о выговоре за прогул», «иск на алименты», «должностная инструкция бухгалтера», «счет на оплату»).
  Sums, dates, terms and everyday words in the request («с 15 января 2027 года», «за свой счет», «в долг», «на машину») do not spoil the choice, plain and general forms go before those for one case,
  and a form for the opposite («без условия об испытательном сроке», «с отработкой») is not put first. The name of a paper alone is a request too («брачный контракт», «ДКП машины», «дарственная на квартиру», «ТОРГ-12», «авансовый отчет»); `forms_note` says when none is close or none was found.
- `read what=attachments` reads the text of PDF, DOC and XLS too: forms with comments on their risks, filled-in samples of official forms, tariffs, regional lists. Dates and percents of XLS and XLSX
  come as they are shown (23.12.2026, not 46379), and the characters of official forms that stand in a box each come as words, time sheets keep a column for every day.
  Tables of a PDF are read by their ruling lines, values filled into the fields of a form and the comments in its margin are in the text, pages are marked, DOC has the automatic numbers of its points, XLS the notes of its cells.
  A page that is only a drawing or a scan is named, so that the user can be given the link, and so is a form that is a picture with values typed over it.
  Ticks of a PDF are shown (☑, ☐), DOCX has the automatic numbers and letters of its points and its footnotes, sheets of XLSX their names, with a mark on hidden ones.
  RTF has its footnotes apart from the sentence; days of a calendar stand in the rows of their weekdays.
  Empty cells keep the values under their headings. `contains` gives only the lines of the file with these words, also when a phrase goes over the end of a line.
- `norms_changed_since` on a consultation (its card, its text, search results, `similar_questions`): the articles amended after it was written, in the very paragraph it
  refers to with all its points, or anywhere when it refers to the article as a whole, the articles and chapters that were repealed (ЕНВД), first of all, and the acts that are no longer in force; «changed from» is the first day of the new text, with the date of the amending act, which may be older than the consultation; `norms_unchecked` names the results there was no time to check. A 2023 answer about court fees is marked with ст. 333.21 НК РФ.
- `overturned=true` in `search`: only decisions that a higher court later overturned or changed, e.g. those of one judge.
- `editions` compares every part of an article with itself, also after renumbering: it no longer misses a change when the old sentence
  still stands in another part (fines in ст. 12.15 and 12.16 КоАП). It compares annexes too, those of government rules («приложение 1(1)»)
  included, names the acts that amended them, and shows a changed stretch of a table with its rows. Fees and fines of one point («2)») are never
  set against those of another, the notes of an article are told from its parts, an act named only in the text («утратил силу. - …») is
  given in `amended_by`, steps of a scale that was cut anew are not paired, rows of annexes (the signs of the ПДД) are known by their numbers, and `current_as_of` says up to what day changes are known.
- `validity_note`: an act formally in force whose notes say it is not applied or loses force on a day to come. The status of a document
  stands in every part of it that is read, not only in the card. Also an act whose term is limited («действие ограничено 1 января 2027 года»).
- `act_hint` in a title search that found no act in force: its name may use another word («предоставление» for «оказание»).
- `similar_questions` in a search in everyday words: up to five guides and answers whose titles are close to the question, also when they do
  not hold every word of it («Муж не платит алименты» gives «Как заставить платить алименты на детей?»).
- Short nouns are found in every case: «суд» also finds «суда», «муж» finds «мужья»; «перечень» finds «перечня», «день» finds «дня».
  «Время» finds «времени», «имя» finds «имени», «земля» finds «земель», «деньги» finds «денег». «Мать», «пеня», «брат», «судей», «часто», «купить» and a dozen more no longer bring other
  words («мат», «пена», «брать», «суд», «часть», «купля»), and «налогов», «исков», «грузов» no longer bring «налоговый», «исковой», «грузовой».
- A title search puts the act above the decisions about it, also when the title names only a part of the act («Правила содержания общего
  имущества» gives the постановление N 491), treats rulings of a plenum as acts, puts letters about an act, acts that only amend others, drafts, acts of regions, repealed and long untouched acts lower
  (unless the title asks for them: «проект …», «о внесении изменений …», the whole name of a letter or of a repealed act). A law that also amends others («Об автомобильных
  дорогах … и о внесении изменений …») is no longer put below. Amendments of a code of rules («Изменение N 4 СП 59.13330») are below the code itself. The search also names the word that leaves it empty (`without_word`).
- An empty answer says more: `party_note` names participants with a similar name or a mistyped ИНН / ОГРН, `kind_note` the kinds like the one asked for, a misspelt `topic`, `dispute` or `outcome` brings the near ones;
  `query_note` tells when words in parentheses were not searched as a phrase or a quotation mark has no pair, and an offset past the end is said to be so.
- `read what=find` and `contains` find a number in every way to write it («50000 рублей» for «50 000 рублей» and «пятидесяти тысяч рублей», «450 миллионов» for «450 млн.», «13%» for «13 процентов»), never inside a longer number, and say so in `found_as`.
- An unknown parameter is an error that names those the tool has: `bank` in `search` (it is `banks`) no longer goes unnoticed. `query_note` also tells that there are no operators such as «-слово» or NOT.
- `dispute` takes an article («12.15 КоАП», «ч. 1 ст. 12.8 КоАП РФ»), `number` a case written with Latin letters or as УИД, `what=article` goes on from `from_paragraph`.
  A category that names one thing («увольнение за прогул») no longer brings every case under a heading with one of its words, «159 УК» works without «ст.».
- `banks` = «апелляция» takes in the regional courts of general jurisdiction, «кассация» the Intellectual Property Court.
- `find` knows fractions («1/4» = «одной четверти»), «20 календарных дней» for «20 дней» and the lower end of «от … до … рублей».
- `party` takes a number with a role («7708503727 истец», «7708503727 третье лицо»), `number` takes «N 29н».
- `vocabulary field=term` no longer shows the definition of another term.
- `read`: the last article of an act ends before its annexes, and `unit=annex` reads an annex, also «1(1)» and «A». An edition that has ended or is not yet in
  force is marked in every kind of answer.
- `links` of a new edition names the earlier editions that have more links (`earlier_editions`: the nearest one and those with the most), also of the rulings of plenums and of an article whose heading was reworded.
- `overturned_by` in the card of an overturned court decision and wherever its text is read: a link to the act that overturned it, when that act is in the database;
  also for decisions of УФАС and for numbers such as 304-ЭС25-9600(1,2).
- `card` with `items` marks an edition that has ended or is not yet in force.
- `editions` finds points such as 7(4) and 2.1.1(2), tells the points of a decree from those of the rules it approves («5, ПРАВИЛА ОБУЧЕНИЯ …»), gives the former
  number of a point that moved (`was_part`, `renumbered` when its text is the same), says when the act itself is not applied any more and why, and shows a changed cell with its whole row.
- `editions` with several editions shows the main change of each, names the row of a table («43»), and `links` gives `earlier_editions` for points and with `from_banks` too.
- Verbs whose stem changes are found in their forms: «найти» finds «нашел», «украсть» finds «украл», «взыскать» finds «взыщет», «должен» finds «должна».
- `spelling_note`: Latin letters typed within a Russian word are read as Cyrillic, and a word that no document has is named. A question of more than 25 words
  brings `similar_questions` at once (`too_many_words`).
- A date that does not exist, or one not written YYYY-MM-DD, is an error.
- `references`: a query that is a list of references («ст. 9 Федерального закона от 06.12.2011 N 402-ФЗ; ст. 81 ТК РФ; …», up to 20) checks each: the act in force,
  the place, its status. A wrong date, a name that belongs to another act and a number that several acts bear are pointed out («273-ФЗ»: about education or about corruption);
  «ст. 81, 193 ТК РФ» are two references, an article the next edition adds is said to be coming, an item that is no act of the database does not stop the list.
- `editions` tells what comes without a new edition: `to_come` (the editors' notes on changes to come) and `dated_in_text` (amounts the text itself
  sets for the next years, such as the fixed contributions of ст. 430 НК РФ for 2027).
- Court decisions without a snippet come with `decision`, what that very court decided, in a sentence or two; a search by `dispute`, `judge` or `party` counts the cases by every recorded outcome (`per_outcome`),
  and `outcome_note` says when only a few of the decisions have a recorded one. Bills come with their `stage`.
- `acts_by_title`: the act, the reference table or the digest of changes that bears the name asked for («предельная величина базы страховых взносов 2027»), when thick books hide it.
- Treaties whose application is suspended have a `validity_note`; reviews of court practice replaced by a newer edition are marked (`superseded`), with a link to it.
- `links` to the heading of an article counts the links to all its parts. `banks` also takes «проводки», «последние изменения» and «консультации».
- `read what=find` looks in several documents by one call (`items`), e.g. how each decision treats ст. 333 ГК РФ.
- `known_as` knows a dozen names in common use («антиколлекторский закон», «единое пособие», «семейная ипотека», «закон Яровой»); a word that hardly any document has
  («пришол», «вайлдберис») is named in `spelling_note`; `per_bank` counts the fifteen banks with the most hits.
- A draft that has become law names the act (`adopted_as`): «предельная база взносов 2027» no longer looks as if nothing were adopted. When the rules an act approved are repealed and the act
  itself is not («правила продажи»), `named_act` says so and gives the act to see instead.
- «изменения в трудовом кодексе 2027» brings the digest of the changes of that year, «ключевая ставка» and «производственный календарь» the table; more everyday names of acts are known (ТН ВЭД, ОСАГО, прививки, командировки).
- The group «последние изменения» holds all eight such databases, not one.
- A `dispute` in everyday words («залив квартиры», «долг по расписке») that is no category names the nearest ones and the word none of them has.
- `read what=find`: `context` leaves out the empty cells of tables, so that the row of a profession or a product comes whole; a year is found in the notes of the editors too («С 01.01.2027 …»).
- An old answer that refers to no norm says so (`names_no_norm`); `date_from` and `date_to` hold for `similar_questions` too.
- Of a book the changed norms of the place read are shown, not those of the whole book.

## 1.4.2 (2026-12-23)

- A document whose title holds all the words of the query goes first: «шумят соседи» gives «Что делать, если шумят соседи?»,
  «неустойка поставка» the guides to court practice. Titles of court decisions, repealed acts and old documents weigh less or nothing.
- `matched_date` in a search by dates: the other date of a decision (hearing, operative part) that lies in the range when the one shown does not.
- `editions` with `article`: every article names the acts that amended it (`amended_by`), an article without changes is named beside
  its neighbour («26, 26.1»), an editors' line «Абзац исключен. - Федеральный закон…» is no longer shown as a new text, and
  `left_out` appears only when a change is really left out (`shortened` = long paragraphs were cut).
- `read what=find` names the `article` of every match in an act.
- `law_hint` also for queries of two words and with quotes.
- `links`: `within_the_act` = references to other places of the same act, which were left out without a word. Copies of one
  document in several banks are one entry with `also_in`, as in `search`.
- An empty search by number and conditions says which condition is in the way; `date_from` later than `date_to` and reading beyond the
  end of a document are errors; an edition without an end has `edition_to` = open in `card` too.

## 1.4.1 (2026-12-23)

- A word no longer finds other words with the same beginning: «вернуть» / «верный», «часть» / «час», «судья» / «суд», «предложены» /
  «предложение», «ФСБУ» / «ФСБ». A verb and its noun («отказаться» / «отказ») are two words: name both when both will do.
- `reviewed_only=true` in a search leaves out rulings by which the Supreme Court refused to take a case up.
- `in_force=true` leaves out drafts and bills too, unless `banks` names their banks.
- `editions` with `article` no longer shows a point as gone when only its punctuation changed, and names the amending law also when
  that law had amended the article before.
- `law_hint` looks at the results shown and at the law of the country only, and no longer depends on `limit`.
- `read what=find`: `found` counts all matches, `shown` those returned; `paragraphs_with_each` tells which substring is in the way.
- `vocabulary field=term`: definitions of terms named with their field («Конфликт интересов на государственной службе»), longer terms
  when `limit` asks for them, none that only repealed acts define.

## 1.4.0 (2026-12-23)

- `outcome` «удовлетворены» no longer finds refusals («В удовлетворении … отказано»); «отказано» finds them as before.
- `"фраза один"|"фраза два"` in a query means either phrase, without parentheses. Until now it was read as something else
  and lost most of the documents without a word.
- `editions`: `article` takes articles and chapters together («145, глава 26.2»; the chapter was ignored and the answer said
  that nothing had changed). `unchanged` names the articles asked about that did not change, `not_found` those the act does
  not have, and `amended_by_note` says when the text names no amending act.
- `in_force=true` also leaves out acts whose time or purpose has passed: the budget of a past year, for one. An amending act the database holds to be in force stays.
- `review_refused` = the Supreme Court refused to take the case up: `outcome` is then that of the courts below and the ruling
  is no position of the Supreme Court.
- `vocabulary field=term` recognises more definitions («Судьями являются…», «именуется брокером», «Под конфликтом
  интересов… понимается») and shows as many terms as `limit` asks for.
- `law_hint` in a search in everyday words: no code or law in force is among the first documents, find the act by its title or
  search in the words of the law.
- `card` with `items` says how many files are attached; court decisions with several dates have their date, number and court.
- After five minutes without a call the server gives its memory back: about 60 MB instead of 500 and more.

## 1.3.0 (2026-12-23)

- `search` finds by the classifier of the database, without guessing words: `dispute` (category of a court case,
  «поставка неустойка») and `outcome` («удовлетворены частично», «отказано», «новое рассмотрение»; also decisions of the
  competition authority) for court practice, `topic` («средний заработок» or the number «3.12.4.1») for any document. They
  combine with each other and with words, dates and the other conditions; `rubrics` in the answer says what was matched.
  The exact name of a rubric in quotes leaves out its neighbours: `dispute` = «"поставка" неустойка» without electricity
  supply and state procurement; the exact name of an outcome needs no quotes. `outcome` is the result of the whole case, not of one claim.
- `editions` tells what changed: `article` = when and how the text changed (`was` / `now`), with the amending acts: one
  article, several («81, 193»), a chapter («глава 26.2») or a point of an act without articles («3.2»). Of a long paragraph
  every changed place is shown. `since` = the articles changed, added and repealed in every edition from that date on,
  coming ones included. «Что изменилось в КоАП за год» is one call. `unfinished` = earlier editions are still open.
- `topic` also takes the subjects that single banks keep: keywords of УФАС cases («антидемпинговые меры»), accounts («план
  счетов 60») and business operations, kinds of contracts, stages of bills. `vocabulary` names the banks that have them.
  When no rubric holds the words, `vocabulary` shows those with near forms («списание» finds «списанной»).
- `vocabulary field=term` = which laws define a term and how: «близкие родственники» in КоАП and УПК side by side. Any form and
  order of the words; codes and laws first, in the edition of today. The list is that of the editors and not complete.
- `search` and `card` say in `status` and `status_reason` when a decision was overturned or changed in part, or an act lost
  force in fact, and by what: 13,000 decisions of УФАС that a court declared unlawful were shown as valid. `in_force=true`
  leaves them out.
- `links` names the kinds of links as the database does: «explains» was shown as «ratifies». Incoming links come from
  every bank in turn, the more important first; `from_banks` takes groups; links to a paragraph that got a new label are found.
- `banks` of a search takes groups: «кассация», «арбитражная кассация», «кассация общей юрисдикции», «апелляция»,
  «суды общей юрисдикции», «высшие суды», «формы» (forms and business papers).
- The database marks as current the edition of the day of its update. When that one has ended since, `search`, `read` and
  `card` say so: `edition_to` and `in_force_today` with the id and link of the edition to read and cite.
- A search of court decisions shows `higher_courts`: acts of the supreme courts that the newest cases found refer to. `main`
  = the ones the practice rests on, `recent` = those of the last year and a half, which may have changed it. Read the
  recent ones before relying on older decisions.
- `not_in_force` and `in_force=true` count on today, not on the day of the database update: an act that has taken effect
  since then is no longer marked or left out.
- A search that finds nothing says what is in the way: `without_only` = documents found without each one of the conditions,
  `without_word` = without each one of the words.
- `search` shows a document that stands in several banks once, with `also_in` for its copies (`next_offset` when they took
  places on the page), `files` = the number of attached files, and amendments instead of the list of publications in the
  snippet of an amending act. A supreme court in `title` is found by its full and its short name (ВАС, ВС, КС).
- `read what=fragments` says when a fragment was cut: `truncated` and `next_paragraph`. `read what=find` with `context`
  gives `passages`: near matches together, no paragraph twice.
- `read what=find` also looks in the notes of the editors (`in_editors_notes`) and goes on from `next_paragraph`.
- `read what=article` finds articles with very long names (ст. 7.30.1 КоАП).
- `*` after a short beginning takes the most used words: «дет*» stopped in the alphabet before «дети» and found nothing.
- `title` takes alternative phrases in parentheses, as `query` does. Numbers and names are searched as they are written:
  305-ЭС23-2969, купля-продажа, «закупок товаров, работ, услуг».
- Shorter answers. `search` and `links` give the title only inside `link`. `search`: `word_forms` is one line per word, `dispute` holds only the categories asked for, links do
  not repeat the digest. `editions` lists those around the date, the current and the future ones (`all` for the rest).
  `read what=find` cuts a long paragraph to the places of the match, marked […].
- `card` with `items` gives brief cards of up to 20 documents in one call, to compare cases.
- `card` shows `dispute`, `outcome` and `topics`; search results of court practice show `outcome`.
- `vocabulary` lists the rubrics (field=topic / dispute / outcome), with `bank` also how many documents carry each.
- `databases` answers with the country, the date and the number of banks instead of a list of 13,000 characters.
  `banks=names` lists the banks with what each holds (there were only codes before), `banks=counts` adds documents and dates.
- `feedback` ends with a message for the user: the whole report as a markdown block to copy, then a short link to a new
  GitHub issue to paste it into, also after an addition (`append_to`). Installations that save reports as files get it too. Repeat it unchanged.
  The single word «feedback» or «фидбек» after the server was used is enough: call the tool, do not ask what is meant.

## 1.2.0 (2026-12-22)

- `read` shows the notes of the database's editors, which were missing before: Constitutional Court rulings on a norm,
  coming changes, errors in the source, "up to date as of" lines of ready solutions. They stand in {braces} before the
  paragraph they belong to (`note` in what=find): not text of the act, never quote them as the norm.
- `read what=outline` gives the contents the program itself shows, so orders with numbered sections, annexes, ready
  solutions and books have an outline too, not only acts with articles. `depth` still lists parts, chapters and articles.
- Files attached to documents (forms, tables, scans) are available: `card` lists their names in `attachments`,
  `read what=attachments` gives a link that downloads each one, and with `number` the text of a DOCX, XLSX, RTF or HTML.

## 1.1.1 (2026-12-22)

- `links` works on the Russian database. Incoming links were missing for most acts there: the Labour Code showed 0
  documents, now 28,009. Bank numbers in the link indexes, partly mixed up before, are determined correctly.
- A search by title puts the code or law itself first. Drafts, letters and court rulings that name it stood above
  «Трудовой кодекс» or «О защите прав потребителей» when no kind or bank was given.
- Outgoing links of court rulings that were shown without any links are read (blocks with 2-byte field numbers).

## 1.1.0 (2026-12-22)

- After an installation or an update of the database a search no longer waits until the index tables of all banks are
  built: the legislation (LAW) and the small banks are ready first and are searched at once. While other banks are
  not ready, `search` and `databases` carry one line, `indexing`: how many banks are ready and which were not searched.
- The tables are ready much sooner: under a minute instead of 9 for the full Russian database. Which page of an index
  holds a word is now read from the program's own directory in the index file instead of reading the whole file.

## 1.0.0 (2026-12-22)

- A database folder deleted, renamed or disconnected while the server runs no longer breaks calls about the other
  databases: it is listed in `missing_folders`, and works again when the folder is back.
- During a database update a wrong call gets its real reason (no such database, unknown bank) instead of the advice
  to wait until the update ends.

## 0.13.9 (2026-12-22)

- `search` finds court cases by participant: `party` takes a company or a person (`Норильский никель`), with the role if
  needed (`Норильский никель ответчик`), an ИНН or an ОГРН. It combines with text words, dates and the other conditions,
  and results name the participant with the role. Legal forms (ООО, ПАО, ИП) are ignored: cases write them differently.
- A search by document number over the whole Russian database no longer runs the server out of memory, and takes
  a fraction of a second instead of tens of seconds: the number is looked up in the bank's sorted index, in every
  letter case, instead of reading all numbers. Numbers with any punctuation are found, such as `04-1-02/592@` and
  the double case numbers of courts: `8Г-13513/2026[88-16381/2026]`, `7-73/2026(7-1150/2025;)`.
- A short number (`1`, `99`) no longer brings unrelated documents: only whole numbers of a document match, not parts
  of longer ones.
- Banks that the program's merged dictionary (`COMMON\CONS.NX0`) shows hold neither the number nor a word of the
  query are not opened; results are the same, number searches and rare words are faster.
- Searches run in a process of their own, four banks at a time: a text search over the whole Russian database takes
  2-4 s, two to three times less than one bank after another. Other calls are answered while a search runs.
- The server needs far less memory: about 40 MB after start (was 2.1 GB) and 0.7-1.2 GB during heavy searches (was
  4 GB). Three minutes after the last search the search process ends and gives its memory back; the next search
  takes about a second longer.
- After a database update the tables of the changed files are built in the background; a search made before that is
  done takes longer.
- The biggest court banks are searchable: words in MARB, SOCN, MOB and PAS (index files over 4 GB were not
  recognised), case numbers in ARB, MARB and SOCN (the number field stopped at a value with very many documents).

## 0.13.8 (2026-12-21)

- Links work for a database in a folder with Russian letters (`C:\Консультант`), whatever the language of Windows:
  answers carried no link there, because the registered program path was read in the console code page.

## 0.13.7 (2026-12-21)

- `read what=find` finds table rows: a table cell is a paragraph of its own, so when no single paragraph holds
  all substrings, two neighbouring paragraphs that hold them together are a hit, marked with `through`
  (e.g. "индивидуального предпринимателя" + "базов" finds the row "1.7. индивидуального предпринимателя |
  0,5 базовой величины" of the state duty table).

## 0.13.6 (2026-12-21)

- No ChatGPT plugin: ChatGPT Desktop (Work mode) and Codex start the server directly, registered with
  `codex mcp add`. Chat mode of ChatGPT Desktop does not get local MCP tools (openai/codex#38162).
- `setup` prints the commands for each client with the full path to node.exe, so the client does not need node on
  PATH; for Claude Desktop it prints the config entry to add while the app is closed.
- No PowerShell scripts in the installation: README and AGENTS.md give the steps.
- `feedback` reports carry an Environment line (Node, Windows, the MCP client and its version) and name the damaged
  banks that search skips.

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
