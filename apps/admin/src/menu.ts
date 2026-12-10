import type { IconName } from '@jso/ui';

export type MenuGroup = 'work' | 'lots' | 'money' | 'people' | 'system';

/** Admin sections grouped as in the design (AdminNav): Работа · Лоты и торги · Деньги · Люди · Система. */
/** `manual`: shown only when payments go by requisites (stage 15, «до ТОО»). */
export const MENU: Array<{ key: string; path: string; stage: number; icon: IconName; group: MenuGroup; manual?: true }> = [
  { key: 'dashboard', path: '/', stage: 1, icon: 'grid', group: 'work' },
  { key: 'moderation', path: '/moderation', stage: 3, icon: 'shield', group: 'work' },
  { key: 'deals', path: '/deals', stage: 6, icon: 'handshake', group: 'work' },
  { key: 'approvals', path: '/approvals', stage: 7, icon: 'checkCircle', group: 'work' },
  { key: 'disputes', path: '/disputes', stage: 7, icon: 'scale', group: 'work' },
  { key: 'lots', path: '/lots', stage: 3, icon: 'home', group: 'lots' },
  { key: 'calendar', path: '/calendar', stage: 3, icon: 'calendar', group: 'lots' },
  { key: 'monitor', path: '/monitor', stage: 5, icon: 'activity', group: 'lots' },
  { key: 'receipts', path: '/receipts', stage: 15, icon: 'receipt', group: 'money', manual: true },
  { key: 'payments', path: '/payments', stage: 4, icon: 'money', group: 'money' },
  { key: 'finance', path: '/finance', stage: 4, icon: 'sigma', group: 'money' },
  { key: 'payouts', path: '/payouts', stage: 7, icon: 'send', group: 'money' },
  { key: 'users', path: '/users', stage: 2, icon: 'users', group: 'people' },
  { key: 'organizations', path: '/organizations', stage: 2, icon: 'building', group: 'people' },
  { key: 'verifications', path: '/verifications', stage: 2, icon: 'idCard', group: 'people' },
  { key: 'sanctions', path: '/sanctions', stage: 7, icon: 'ban', group: 'people' },
  { key: 'audit', path: '/audit', stage: 7, icon: 'list', group: 'system' },
  { key: 'legal', path: '/legal', stage: 2, icon: 'file', group: 'system' },
  { key: 'operator', path: '/operator', stage: 2, icon: 'landmark', group: 'system' },
  { key: 'settings', path: '/settings', stage: 3, icon: 'settings', group: 'system' },
  { key: 'admins', path: '/admins', stage: 2, icon: 'user', group: 'system' },
  { key: 'demo', path: '/demo', stage: 2, icon: 'flask', group: 'system' },
];

export const GROUPS: MenuGroup[] = ['work', 'lots', 'money', 'people', 'system'];
