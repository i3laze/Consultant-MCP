/** The codes of the РСФСР, no longer in force, as people call them: «УК РСФСР», «ГПК РСФСР ст. 50», «КЗоТ», «жилищный кодекс РСФСР». */

interface OldCode {
  called: RegExp;
  /** The beginning of its title, spaces round a hyphen left out. */
  title: string;
}

const code = (short: string, name: string, title: string): OldCode => ({ called: new RegExp(`(?<!\\p{L})(?:${short}|${name})\\s+рсфср(?!\\p{L})`, 'iu'), title });
const CODES: OldCode[] = [
  code('ук', 'уголовн\\p{L}+ кодекс\\p{L}*', 'Уголовный кодекс РСФСР'),
  code('упк', 'уголовно\\s?-\\s?процессуальн\\p{L}+ кодекс\\p{L}*', 'Уголовно-процессуальный кодекс РСФСР'),
  code('гк', 'гражданск\\p{L}+ кодекс\\p{L}*', 'Гражданский кодекс РСФСР'),
  code('гпк', 'гражданск\\p{L}+ процессуальн\\p{L}+ кодекс\\p{L}*', 'Гражданский процессуальный кодекс РСФСР'),
  code('жк', 'жилищн\\p{L}+ кодекс\\p{L}*', 'Жилищный кодекс РСФСР'),
  code('зк', 'земельн\\p{L}+ кодекс\\p{L}*', 'Земельный кодекс РСФСР'),
  code('вк', 'водн\\p{L}+ кодекс\\p{L}*', 'Водный кодекс РСФСР'),
  code('итк', 'исправительно\\s?-\\s?трудов\\p{L}+ кодекс\\p{L}*', 'Исправительно-трудовой кодекс РСФСР'),
  code('ко?бс', 'кодекс\\p{L}* о браке и семье', 'Кодекс о браке и семье РСФСР'),
  { called: /(?<!\p{L})(?:коап\s+рсфср|кодекс\p{L}*\s+рсфср\s+об\s+административных\s+правонарушениях)(?!\p{L})/iu, title: 'Кодекс РСФСР об административных правонарушениях' },
  { called: /(?<!\p{L})(?:кзот(?:а|у|е|ом)?|кодекс\p{L}*\s+законов\s+о\s+труде)(?:\s+(?:рсфср|рф|российской федерации))?(?!\p{L})/iu, title: 'Кодекс законов о труде Российской Федерации' },
];
/** What may stand beside the name: a part of the code, the word for its edition. */
const BESIDE = /^(?:ст(?:ать\p{L}*)?|п(?:ункт\p{L}*)?|ч(?:аст\p{L}*)?|глав\p{L}*|ред(?:акци\p{L}*)?|действ\p{L}*|в|на|от|г|год\p{L}*|старый|прежний)$/iu;

/** The beginning of the title of the code the text names, when it names nothing else. */
export function oldCodeNamed(text: string): string | undefined {
  const found = CODES.find((c) => c.called.test(text));
  if (!found) return undefined;
  const rest = text.replace(found.called, ' ').match(/\p{L}+/gu) ?? [];
  return rest.every((w) => BESIDE.test(w)) ? found.title : undefined;
}

export const titleBegins = (title: string, name: string): boolean => title.replace(/^[^\p{L}]+/u, '').replace(/\s*-\s*/g, '-').startsWith(name);
