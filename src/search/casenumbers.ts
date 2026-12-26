/** The number of a case: "А41-74275/24", "305-ЭС23-2969". */
export const CASE_NUMBER = /(?<![\p{L}\d-])(?:\d\d[A-ZА-Я]{2}\d{4}-\d\d-\d{4}-\d{6}-\d\d|[АA]\d{1,3}-\d+\/\d{2,4}|[ФF](?:0\d|10)-\d+\/\d{2,4}|\d{1,3}-(?:ЭС|КГ|КГПР|АД|ИКГ|ПЭК|УД|КАД|ES|KG|AD|UD)\d\d-\d+(?:-[КАKA]\d+)?(?:\s?\(\d+\))?|\d{1,2}АП-\d+\/\d{2,4})(?![\d/])/giu;
/** "33-1234/2022", "88-26577/2022", "2-15/2023": every region has such a number, and contracts are numbered so too. */
const GENERAL_NUMBER = /(?<![\p{L}\d\/-])(?<!догово\p{L}+ (?:N |№ ?)?)(?:[1257]|1[0126]|22|33|55|66|77|88)[аaгук]?-\d{1,6}\/(?:19|20)\d\d(?:\s?\(\d+-\d+\/\d{4}\))?(?![\d\/])/giu;
export const SAME_NUMBERS = 'courts of every region number their cases so: see which court is meant, or name it in title';
const ABOUT_A_CASE = /(?<!\p{L})(?:дел(?:о|а|у|е|ом)|определени|решени|постановлени|приговор|кассаци|апелляци|жалоб|суд|.{3,5}горсуд|.{3,5}облсуд)/iu;
/** A case is spoken of, or the number is all there is. */
const meansACase = (text: string): boolean => ABOUT_A_CASE.test(text) || /^\s*(?:(?:N|№)\s*)?[^\s]+\s*$/u.test(text);
export const caseNumbers = (text: string): string[] => [...new Set([...(text.match(CASE_NUMBER) ?? []), ...(meansACase(text) ? text.match(GENERAL_NUMBER) ?? [] : [])])];
/** Words that stand by the number of a case and tell nothing of its subject: they are in every decision. */
const CASE_WORDS = /(?<!\p{L})(?:чем|(?:за)?кончил\p{L}*|решени\p{L}*|постановлени\p{L}*|определени\p{L}*|дел(?:о|а|у|е|ом)|уид|номер\p{L}*|от|по|n)(?!\p{L})|№|\(\s*\)/giu;
/** The words without the number; numbered = it was taken for that of a case, whatever stands beside it in this text. */
export const besidesCase = (text: string, numbered = meansACase(text)): string => text.replace(CASE_NUMBER, ' ').replace(numbered ? GENERAL_NUMBER : /$^/, ' ').replace(CASE_WORDS, ' ').replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').trim();
