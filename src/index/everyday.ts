/**
 * Laws and benefits people know by a name that neither the act nor the editors of the database use. Only names of one act,
 * each with its number and date; the edition is looked up in the database.
 */
const EVERYDAY: [RegExp, string][] = [
  [/антиколлекторск|закон\p{L}* о коллектор/u, 'Федеральный закон от 03.07.2016 N 230-ФЗ'],
  [/един(?:ое|ого|ому|ым|ом) (?:детск\p{L}* )?пособи/u, 'Постановление Правительства РФ от 16.12.2022 N 2330'],
  [/семейн\p{L}* ипотек/u, 'Постановление Правительства РФ от 30.12.2017 N 1711'],
  [/(?:закон|пакет)\p{L}* яров/u, 'Федеральный закон от 06.07.2016 N 374-ФЗ'],
  [/закон\p{L}* (?:димы яковлева|подлецов)/u, 'Федеральный закон от 28.12.2012 N 272-ФЗ'],
  [/маткапитал|материнск\p{L}* капитал/u, 'Федеральный закон от 29.12.2006 N 256-ФЗ'],
  [/самозанят/u, 'Федеральный закон от 27.11.2018 N 422-ФЗ'],
  [/гаражн\p{L}* амнисти/u, 'Федеральный закон от 05.04.2021 N 79-ФЗ'],
  [/дальневосточн\p{L}* гектар/u, 'Федеральный закон от 01.05.2016 N 119-ФЗ'],
  [/антитабачн|закон\p{L}* о курени/u, 'Федеральный закон от 23.02.2013 N 15-ФЗ'],
  [/правила? (?:предоставлени\p{L}* )?коммунальн\p{L}* услуг/u, 'Постановление Правительства РФ от 06.05.2011 N 354'],
];

/** The numbers and dates of the acts that everyday words of a request mean. */
export function everydayActs(text: string): string[] {
  const words = text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
  return EVERYDAY.filter(([name]) => new RegExp(`(?<!\\p{L})(?:${name.source})`, 'u').test(words)).map(([, act]) => act);
}
