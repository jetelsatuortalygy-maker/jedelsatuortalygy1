import type { MessageTree } from '../types';
import { common } from './common';
import { errors } from './errors';
import { admin } from './admin';
import { web } from './web';
import { notifications, sms } from './notifications';

export const messages = { common, errors, admin, web, notifications, sms } satisfies MessageTree;
