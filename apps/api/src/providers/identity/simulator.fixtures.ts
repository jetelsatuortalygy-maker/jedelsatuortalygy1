/** Special ИИН/БИН for the Smart Bridge simulator (docs/05). */
export const SIM_IIN = {
  REJECTED: '800101300918',
  TIMEOUT_FIRST: '800101300928',
  REPEATED_RESPONSE: '800101300938',
  UNAVAILABLE: '800101300948',
  BANNED: '800101300958',
} as const;

export const SIM_COMPANIES: Record<string, { name: string; directorIin: string; founders: string[] }> = {
  '150540000126': { name: 'ТОО «Демо Недвижимость»', directorIin: '910707300003', founders: ['910707300003'] },
  '190640000157': { name: 'ТОО «Связанная Компания»', directorIin: '800101300958', founders: ['800101300958', '870404400002'] },
  // Stage 12 (docs/05): the demo bank (accredited by the seed; its director is the «Сотрудник банка» demo account) and
  // a second bank that nobody has added yet (the e2e scenario registers its director and the admin accredits it).
  '940540000305': { name: 'АО «Демо Банк»', directorIin: '860606400019', founders: [] },
  '940540000317': { name: 'АО «Тест Банк»', directorIin: '860606400029', founders: [] },
};

const FIRST = ['Айгерим', 'Ерлан', 'Асель', 'Нурлан', 'Дана', 'Арман', 'Гульнара', 'Бауыржан', 'Сауле', 'Данияр', 'Мадина', 'Тимур'];
const LAST = ['Сейткали', 'Ахметов', 'Жумабаева', 'Касымов', 'Нурпеисова', 'Омаров', 'Искакова', 'Мусин', 'Абенова', 'Тулегенов'];

/** Known names for seed accounts so the demo reads naturally. */
export const SIM_NAMES: Record<string, string> = {
  '900101300007': 'Владелец Системы',
  '850515400002': 'Админ Первый',
  '920303300009': 'Админ Второй',
  '880808400000': 'Ерлан Продавцов',
  '910707300003': 'Арман Директоров',
  '870404400002': 'Дана Представителева',
  '930909300005': 'Айгерим Покупатель-1',
  '000101500001': 'Нурлан Покупатель-2',
  '890101300012': 'Асель Покупатель-3',
  '990101300013': 'Тимур Покупатель-4',
  '960606300013': 'Мадина Покупатель-5',
  '970707300034': 'Данияр Покупатель-6',
  '980808300055': 'Сауле Покупатель-7',
  '800101300958': 'Забанен Забанович',
  '860606400019': 'Жанар Банкова',
  '860606400029': 'Самат Кредитов',
};

export function simulatedName(iin: string): string {
  if (SIM_NAMES[iin]) return SIM_NAMES[iin];
  let h = 0;
  for (const c of iin) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `${FIRST[h % FIRST.length]} ${LAST[(h >>> 8) % LAST.length]}`;
}
