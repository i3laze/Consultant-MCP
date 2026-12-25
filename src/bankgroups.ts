/**
 * Groups of banks that `banks` of a search takes instead of names. The codes are those of the product
 * and the same in every installation; a group brings the banks of it that are installed.
 */
interface Group {
  names: string[];
  banks: RegExp;
}

/** Cassation courts of the ten districts (commercial courts). */
const COMMERCIAL_CASSATION = 'ACN|ADV|AMS|APV|ASK|ASZ|AUR|AVS|AVV|AZS';
/** Cassation courts of general jurisdiction, the military one included. */
const GENERAL_CASSATION = 'KSOJ\\w+';
/** Courts of the regions and appeal courts of general jurisdiction, Saint Petersburg, military ones. */
const REGIONAL = 'SO(?:CN|DV|KI|PV|SB|SK|SZ|UG|UR|AS)|SARB|OFS|RASVR';

const GROUPS: Group[] = [
  { names: ['кассация'], banks: new RegExp(`^(${COMMERCIAL_CASSATION}|${GENERAL_CASSATION}|SIP)$`) },
  { names: ['арбитражная кассация', 'кассация арбитражная'], banks: new RegExp(`^(${COMMERCIAL_CASSATION}|SIP)$`) },
  { names: ['кассация общей юрисдикции', 'кассация сою'], banks: new RegExp(`^(${GENERAL_CASSATION})$`) },
  // The courts of the regions decide appeals of general jurisdiction.
  { names: ['апелляция'], banks: new RegExp(`^(RAPS\\d+|${REGIONAL}|MARB)$`) },
  { names: ['апелляция общей юрисдикции', 'апелляция сою'], banks: new RegExp(`^(${REGIONAL}|MARB)$`) },
  // The 9th and the 10th appeal courts are in MARB, together with the other courts of Moscow and its region.
  { names: ['арбитражная апелляция', 'апелляция арбитражная'], banks: /^(RAPS\d+|MARB)$/ },
  // SOCN.. = courts of the regions, by cassation district; SOAS = appeal courts; SARB = Saint Petersburg; OFS = military.
  { names: ['суды общей юрисдикции', 'сою'], banks: new RegExp(`^(${GENERAL_CASSATION}|SO(CN|DV|KI|PV|SB|SK|SZ|UG|UR|AS)|SARB|OFS|MARB|RASVR)$`) },
  { names: ['высшие суды', 'верховный суд'], banks: /^ARB$/ },
  { names: ['проводки', 'корреспонденция счетов'], banks: /^KOR$/ },
  { names: ['последние изменения', 'изменения'], banks: /^(IPNK|IPKBO|IPNVBO|IV(BS|GZ|KP|PV|RD|SR))$/ },
  { names: ['консультации'], banks: /^(QUEST|KGL|KOR|PKBO|PBI|CJI)$/ },
  { names: ['формы', 'формы документов', 'бланки'], banks: /^(PAP|FKR\w+)$/ },
];

/** Banks of court decisions, the supreme courts included. */
const COURTS = new RegExp(`^(${COMMERCIAL_CASSATION}|${GENERAL_CASSATION}|RAPS\\d+|SO(CN|DV|KI|PV|SB|SK|SZ|UG|UR|AS)|SARB|OFS|MARB|RASVR|SIP|ARB)$`);

export function isCourtBank(name: string): boolean {
  return COURTS.test(name);
}

/** Order in which documents that cite a norm are worth reading: acts, supreme courts, letters and commentary, courts, forms. */
export function bankRank(name: string): number {
  if (name === 'LAW') return 0;
  if (name === 'ARB') return 1;
  if (bankGroup('формы')!.test(name)) return 9;
  if (bankGroup('кассация')!.test(name)) return 3;
  if (isCourtBank(name)) return 5;
  if (/^(QUEST|KOR|PBI|PPN|PKBO|CJI|PFSVR|PAS)$/.test(name)) return 2;
  return 6;
}

const normal = (s: string): string => s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

/** Banks that hold decisions of general courts together with those of commercial ones, and the banks that have the former again. */
const MIXED: Record<string, string[]> = { MARB: ['SOCN', 'SOKI'], RASVR: ['SOUR'] };
/** Whether to leave the bank out of the group: "how do general courts decide" would be answered with commercial practice. */
export function mixesCommercial(group: string, bank: string, installed: string[]): boolean {
  return !!MIXED[bank] && /^(?:апелляция|суды) (?:общей юрисдикции|сою)$|^сою$/.test(normal(group)) && MIXED[bank].every((b) => installed.includes(b));
}

/** Part of the names of the commercial appeal courts, as the cards have it. */
export const COMMERCIAL_APPEAL = 'арбитражный апелляционный суд';
/** Whether the name is that of the group of commercial appeal courts. */
export const isCommercialAppeal = (name: string): boolean => /^(?:арбитражная апелляция|апелляция арбитражная)$/.test(normal(name));

/** Which bank codes the group of this name holds; undefined when it names no group. */
export function bankGroup(name: string): RegExp | undefined {
  const wanted = normal(name);
  return GROUPS.find((g) => g.names.includes(wanted))?.banks;
}

export const GROUP_NAMES = GROUPS.map((g) => g.names[0]);
