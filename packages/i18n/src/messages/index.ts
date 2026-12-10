import type { MessageTree } from '../types';
import { common } from './common';
import { ds } from './design';
import { errors } from './errors';
import { admin } from './admin';
import { web } from './web';
import { notifications, sms } from './notifications';
import { auth } from './auth';
import { lots } from './lots';
import { assets } from './assets';
import { wallet } from './wallet';
import { auction } from './auction';
import { dutch } from './dutch';
import { deal } from './deal';
import { fee } from './listing-fee';
import { bank } from './bank';
import { security } from './security-ui';
import { securityErrors, securityNotifications, securitySms } from './security';
import { kyc, kycErrors, kycNotifications, kycSms } from './kyc';

export const messages = {
  common,
  errors: { ...errors, ...securityErrors, ...kycErrors },
  admin,
  web,
  notifications: { ...notifications, ...securityNotifications, ...kycNotifications },
  sms: { ...sms, ...securitySms, ...kycSms },
  auth,
  lots,
  assets,
  wallet,
  auction,
  dutch,
  deal,
  fee,
  bank,
  security,
  kyc,
  ds,
} satisfies MessageTree;
