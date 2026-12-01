import type { MessageTree } from '../types';
import { common } from './common';
import { errors } from './errors';
import { admin } from './admin';
import { web } from './web';

export const messages = { common, errors, admin, web } satisfies MessageTree;
