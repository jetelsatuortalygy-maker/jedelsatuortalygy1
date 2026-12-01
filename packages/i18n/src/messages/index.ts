import type { MessageTree } from '../types';
import { common } from './common';
import { errors } from './errors';
import { admin } from './admin';
import { web } from './web';
import { notifications, sms } from './notifications';
import { auth } from './auth';
import { lots } from './lots';

export const messages = { common, errors, admin, web, notifications, sms, auth, lots } satisfies MessageTree;
