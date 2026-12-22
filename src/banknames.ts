/**
 * What the banks of the federal database hold. Their files carry codes only, and the program's own list of names lives in
 * a folder that is emptied after updates; the codes are those of the product and the same in every installation.
 */
const NAMES: Record<string, string> = {
  ACN: 'Арбитражный суд Центрального округа',
  ADV: 'Арбитражный суд Дальневосточного округа',
  AMS: 'Арбитражный суд Московского округа',
  APV: 'Арбитражный суд Поволжского округа',
  ARB: 'Решения высших судов (Верховный Суд, ВАС)',
  ASK: 'Арбитражный суд Северо-Кавказского округа',
  ASZ: 'Арбитражный суд Северо-Западного округа',
  AUR: 'Арбитражный суд Уральского округа',
  AVS: 'Арбитражный суд Восточно-Сибирского округа',
  AVV: 'Арбитражный суд Волго-Вятского округа',
  AZS: 'Арбитражный суд Западно-Сибирского округа',
  CJI: 'Юридическая пресса',
  CMB: 'Постатейные комментарии и книги',
  ESU: 'Документы СССР',
  EXP: 'Эксперт-приложение (акты узкого применения)',
  FKBS: 'Финансовый контроль в бюджетной сфере',
  FKRDR: 'Формы с комментариями о рисках для договорной работы',
  FKRG: 'Формы с комментариями о рисках по госзакупкам (44-ФЗ и 223-ФЗ)',
  FKRKR: 'Формы с комментариями о рисках для корпоративной работы',
  FKRNK: 'Формы с комментариями о рисках по налогам и кадрам',
  GRA: 'Готовые решения. Аренда',
  GRBU: 'Готовые решения. Бюджетный учет, КОСГУ, КВР',
  GRGXLIV: 'Готовые решения. Госзакупки (44-ФЗ)',
  GRIN: 'Готовые решения. Имущественные налоги',
  GRKO: 'Готовые решения. Кадры (отпуск)',
  GRKPP: 'Готовые решения. Купля-продажа и поставка',
  GRKPR: 'Готовые решения. Кадры (прием на работу)',
  GRKRRK: 'Готовые решения. Кадры (режим работы и командировки)',
  GRKU: 'Готовые решения. Кадры (увольнение)',
  GRNDS: 'Готовые решения. Налог на добавленную стоимость',
  GRNNP: 'Готовые решения. Налог на прибыль',
  GRPOU: 'Готовые решения. Подряд и оказание услуг',
  GRXXIII: 'Готовые решения. Госзакупки (223-ФЗ)',
  GRZN: 'Готовые решения. Зарплатные налоги',
  INT: 'Международное право',
  IPKBO: 'Изменения по кадрам (бюджетные организации)',
  IPNK: 'Изменения по налогам и кадрам',
  IPNVBO: 'Изменения по налогам и взносам (бюджетные организации)',
  IVBS: 'Изменения в бюджетном учете и финансировании',
  IVGZ: 'Изменения в регулировании госзакупок',
  IVKP: 'Изменения в регулировании корпоративных процедур',
  IVPV: 'Изменения в проверках органами власти',
  IVRD: 'Изменения в регулировании договоров',
  IVSR: 'Изменения в судебно-претензионной работе',
  KGL: 'Подборки и консультации Горячей линии',
  KOR: 'Корреспонденция счетов',
  KRBO: 'Корреспонденция счетов (бюджетные организации)',
  KSOJF: 'Кассационный военный суд',
  LAW: 'Российское законодательство',
  MARB: 'Суды Москвы и области (9 и 10 арбитражные апелляционные суды, Мосгорсуд, Мособлсуд)',
  MED: 'Медицина и фармацевтика',
  MLAW: 'Законодательство Москвы',
  MOB: 'Законодательство Московской области',
  OFS: 'Окружные (флотские) военные суды',
  ORNN: 'Ответственность за нарушение часто применяемых норм',
  OTN: 'Отраслевые технические нормы',
  PAP: 'Деловые бумаги',
  PAS: 'Практика антимонопольной службы',
  PBI: 'Бухгалтерская пресса и книги',
  PBUN: 'Путеводитель по бюджетному учету и налогам',
  PDR: 'Путеводитель по договорной работе',
  PFGXLIV: 'Позиции ФАС и УФАС по спорным вопросам. Госзакупки (44-ФЗ)',
  PFSVR: 'Позиции ФАС и УФАС по спорным вопросам. Реклама',
  PFSVZK: 'Позиции ФАС и УФАС по спорным вопросам. Защита конкуренции',
  PGU: 'Путеводитель по госуслугам для юридических лиц',
  PISH: 'Проверки и штрафы',
  PKBO: 'Пресса и книги (бюджетные организации)',
  PKG: 'Путеводитель по контрактной системе в сфере закупок',
  PKP: 'Путеводитель по корпоративным процедурам',
  PKS: 'Путеводитель по корпоративным спорам',
  PKV: 'Путеводитель по кадровым вопросам',
  PNPA: 'Проекты нормативных правовых актов',
  PPN: 'Путеводитель по налогам',
  PPS: 'Путеводитель по сделкам',
  PPVS: 'Правовые позиции высших судов',
  PRJ: 'Законопроекты',
  PRSOJ: 'Перспективы и риски споров в СОЮ',
  PRSSP: 'Перспективы и риски арбитражных споров',
  PSG: 'Путеводитель по спорам в сфере закупок',
  PSP: 'Путеводитель по судебной практике (ГК РФ)',
  PSR: 'Подборки судебных решений',
  PSVAOP: 'Позиции судов по спорным вопросам. Административная ответственность и проверки',
  PSVAP: 'Позиции судов по спорным вопросам. Арбитражный процесс',
  PSVBO: 'Позиции судов по спорным вопросам. Бюджетные организации',
  PSVGP: 'Позиции судов по спорным вопросам. Гражданское право',
  PSVGPS: 'Позиции судов по спорным вопросам. Гражданский процесс',
  PSVKP: 'Позиции судов по спорным вопросам. Корпоративное право',
  PSVTP: 'Позиции судов по спорным вопросам. Трудовое право',
  PSVZ: 'Позиции судов по спорным вопросам. Здравоохранение',
  PTS: 'Путеводитель по трудовым спорам',
  QSBO: 'Вопросы-ответы (бюджетные организации)',
  QUEST: 'Вопросы-ответы (Финансист)',
  RASVR: 'Суды Свердловской области',
  RGSS: 'Решения госорганов по спорным ситуациям',
  SARB: 'СОЮ Санкт-Петербурга и Ленинградской области',
  SIP: 'Суд по интеллектуальным правам',
  SOAS: 'Апелляционные суды общей юрисдикции',
  SPB: 'Законодательство Санкт-Петербурга и Ленинградской области',
  STR: 'Строительство',
  UGMI: 'Управление государственным (муниципальным) имуществом',
};

/** Numbered banks of one kind: a code of the series and what its number means. */
const SERIES: { code: RegExp; title: (n: string) => string; all: string }[] = [
  { code: /^RAPS(\d+)$/, title: (n) => `${Number(n)} арбитражный апелляционный суд`, all: 'арбитражные апелляционные суды, по номеру суда' },
  { code: /^KSOJ(\d+)$/, title: (n) => `${Number(n)} кассационный суд общей юрисдикции`, all: 'кассационные суды общей юрисдикции, по номеру суда' },
];

/** Courts of the regions, named after the cassation district of general jurisdiction they belong to. */
const DISTRICTS: Record<string, number> = { SOKI: 1, SOCN: 2, SOSZ: 3, SOUG: 4, SOSK: 5, SOPV: 6, SOUR: 7, SOSB: 8, SODV: 9 };

/** Name of a federal bank by its code; undefined when the code is not known. */
export function bankName(code: string): string | undefined {
  if (code in DISTRICTS) return `Суды общей юрисдикции регионов, ${DISTRICTS[code]} кассационный округ`;
  for (const s of SERIES) {
    const m = s.code.exec(code);
    if (m) return s.title(m[1]);
  }
  return NAMES[code];
}

const SECTIONS: [string, RegExp][] = [
  ['Законодательство', /^(LAW|EXP|ESU|INT|STR|OTN|MED|MLAW|MOB|SPB|PNPA|PRJ)$/],
  ['Суды', /^(ARB|ACN|ADV|AMS|APV|ASK|ASZ|AUR|AVS|AVV|AZS|SIP|KSOJ\w+|RAPS\d+|MARB|SARB|RASVR|OFS|SOAS|SO(KI|CN|SZ|UG|SK|PV|UR|SB|DV))$/],
  ['Антимонопольная служба и другие госорганы', /^(PAS|RGSS|PF\w+)$/],
  ['Позиции судов и подборки практики', /^(PSV\w+|PPVS|PSR|PRSOJ|PRSSP|PKS|PSP|PSG|PTS|ORNN)$/],
  ['Вопросы-ответы, пресса, книги', /^(QUEST|QSBO|KGL|KOR|KRBO|PBI|PKBO|CJI|CMB)$/],
  ['Готовые решения, путеводители, обзоры изменений', /^(GR\w+|PISH|UGMI|IP\w+|IV\w+|PBUN|PDR|PGU|PKG|PKP|PKV|PPN|PPS|FKBS)$/],
  ['Формы и деловые бумаги', /^(PAP|FKR\w+|BORG)$/],
];
const OTHER = 'Другие банки';

/** Banks of a database in sections, one line each: "ACN Арбитражный суд…; RAPS001–008, 011–021 арбитражные…". */
export function describeBanks(banks: { code: string; title?: string }[]): Record<string, string> {
  const out: Record<string, string[]> = {};
  const rest = new Set(banks);
  for (const [section, codes] of [...SECTIONS, [OTHER, /./] as [string, RegExp]]) {
    const here = [...rest].filter((b) => codes.test(b.code));
    if (!here.length) continue;
    const lines: string[] = (out[section] = []);
    for (const b of here) rest.delete(b);
    for (const s of SERIES) {
      const numbers = here.map((b) => s.code.exec(b.code)?.[1]).filter((n): n is string => !!n);
      if (numbers.length > 1) lines.push(`${here.find((b) => s.code.test(b.code))!.code.replace(/\d+$/, '')}${runs(numbers)} ${s.all}`);
    }
    const inSeries = (code: string): boolean => SERIES.some((s) => s.code.test(code) && here.filter((b) => s.code.test(b.code)).length > 1);
    for (const b of here) if (!inSeries(b.code)) lines.push([b.code, b.title].filter(Boolean).join(' '));
  }
  return Object.fromEntries(Object.entries(out).map(([section, lines]) => [section, lines.join('; ')]));
}

/** ["001","002","003","011"] -> "001–003, 011" */
function runs(numbers: string[]): string {
  const sorted = [...numbers].sort();
  const out: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && Number(sorted[j + 1]) === Number(sorted[j]) + 1) j++;
    out.push(j > i ? `${sorted[i]}–${sorted[j]}` : sorted[i]);
    i = j + 1;
  }
  return out.join(', ');
}
