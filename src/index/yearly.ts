/**
 * Acts of which there is one for every year: budgets of regions and funds, the subsistence minimum of a region.
 * «бюджет Московской области на 2026 год», «прожиточный минимум в Москве» have too few and too common words for a text search.
 */

export interface YearlyAct {
  bank: string;
  /** Words of the title in capitals, to look it up by. */
  words: string[];
  /** The title of the act of that year. */
  title: (year: string) => RegExp;
}

const REGIONS: { called: RegExp; bank: string; name: string }[] = [
  { called: /московск\p{L}+ обл\p{L}*|подмосковь\p{L}*|(?<!\p{L})мособл\p{L}*/iu, bank: 'MOB', name: 'Московской области' },
  { called: /ленинградск\p{L}+ обл\p{L}*|(?<!\p{L})ленобл\p{L}*/iu, bank: 'SPB', name: 'Ленинградской области' },
  { called: /(?<!\p{L})москв\p{L}*/iu, bank: 'MLAW', name: '(?:города |г\\. ?)?Москв[ыеа]' },
  { called: /санкт-петербург\p{L}*|(?<!\p{L})(?:петербург\p{L}*|спб|питер\p{L}{0,2})(?!\p{L})/iu, bank: 'SPB', name: 'Санкт-Петербург[ае]' },
];
const MEDICAL = /(?<!\p{L})(?:т?фомс|омс)(?!\p{L})|(?:территориальн\p{L}+ |федеральн\p{L}+ |городск\p{L}+ )?фонд\p{L}* обязательного медицинского страхования/iu;
const SOCIAL = /(?<!\p{L})(?:сфр|соцфонд\p{L}*)(?!\p{L})|социальн\p{L}+ фонд\p{L}*|фонд\p{L}* пенсионного и социального страхования/iu;
/** What may stand beside the names: with any other word the question is about something else. */
const BESIDE =
  /^(?:закон\p{L}*|постановлени\p{L}*|об?|в|во|на|по|для|и|за|от|г|год\p{L}*|город\p{L}*|област\p{L}*|рф|росси\p{L}*|российской|федерации|какой|какова|каков|сколько|какая|величин\p{L}*|размер\p{L}*|установлен\p{L}*|утвержд\p{L}*|плановый|период|душу|населения|трудоспособн\p{L}*|дет\p{L}{1,3}|ребен\p{L}*|пенсионер\p{L}*|сейчас|сегодня|действующ\p{L}*)$/iu;

/** The act the text asks for and nothing else, with the year when it names one. */
export function yearlyAsked(text: string): { act: YearlyAct; year?: string } | undefined {
  if (/[*|"]/.test(text)) return undefined;
  const plain = text.replace(/ё/g, 'е').replace(/Ё/g, 'Е');
  const minimum = /прожиточн\p{L}+ минимум\p{L}*/iu;
  const budget = /(?<!\p{L})бюджет\p{L}{0,2}(?!\p{L})/iu;
  const subject = [minimum, budget].find((s) => s.test(plain));
  if (!subject) return undefined;
  const region = REGIONS.find((r) => r.called.test(plain));
  const fund = subject === budget ? [MEDICAL, SOCIAL].find((f) => f.test(plain)) : undefined;
  if (!region && !fund) return undefined;
  const rest = [subject, region?.called, fund].reduce((s, r) => (r ? s.replace(r, ' ') : s), plain);
  const years = [...new Set(rest.match(/(?<!\d)20\d\d(?!\d)/g) ?? [])];
  if (years.length > 1 || /\d/.test(rest.replace(/20\d\d/g, ' '))) return undefined;
  if (!(rest.match(/\p{L}+/gu) ?? []).every((w) => BESIDE.test(w))) return undefined;
  const year = years[0];
  if (subject === minimum) {
    return { act: { bank: region!.bank, words: ['ПРОЖИТОЧНОГО', 'МИНИМУМА', 'ВЕЛИЧИНЫ'], title: (y) => new RegExp(`^Постановление Правительства [^"]*"Об? (?:установлении )?величин[ыеу] прожиточного минимума [^"]*${region!.name}[^"]* на ${y} год`, 'iu') }, year };
  }
  if (fund === SOCIAL) {
    return region ? undefined : { act: { bank: 'LAW', words: ['БЮДЖЕТЕ', 'ФОНДА', 'СТРАХОВАНИЯ'], title: (y) => new RegExp(`^Федеральный закон [^"]*"О бюджете Фонда пенсионного и социального страхования[^"]* на ${y} год`, 'iu') }, year };
  }
  if (fund === MEDICAL) {
    const whose = !region ? 'Федерального фонда' : region.bank === 'MLAW' ? 'Московского городского фонда' : 'Территориального фонда';
    const at = region && region.bank !== 'MLAW' ? ` ${region.name}` : '';
    return { act: { bank: region?.bank ?? 'LAW', words: ['БЮДЖЕТЕ', 'ФОНДА', 'СТРАХОВАНИЯ'], title: (y) => new RegExp(`^(?:областной |федеральный )?закон [^"]*"О бюджете ${whose} обязательного медицинского страхования${at} на ${y} год`, 'iu') }, year };
  }
  return { act: { bank: region!.bank, words: region!.name.startsWith('Ленин') ? ['БЮДЖЕТЕ', 'ОБЛАСТНОМ'] : ['БЮДЖЕТЕ'], title: (y) => new RegExp(`^(?:областной )?закон [^"]*"(?:О|Об областном) бюджете ${region!.name} на ${y} год`, 'iu') }, year };
}
