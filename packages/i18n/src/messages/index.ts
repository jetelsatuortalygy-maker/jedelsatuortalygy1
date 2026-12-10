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
import { manualPayErrors, manualPayNotifications, manualPaySms, pay } from './manual-pay';
import { preTooErrors, preTooNotifications, preTooSms, pt } from './pre-too';

export const messages = {
  common,
  errors: { ...errors, ...securityErrors, ...kycErrors, ...manualPayErrors, ...preTooErrors },
  admin,
  web,
  notifications: { ...notifications, ...securityNotifications, ...kycNotifications, ...manualPayNotifications, ...preTooNotifications },
  sms: { ...sms, ...securitySms, ...kycSms, ...manualPaySms, ...preTooSms },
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
  pay,
  pt,
  ds,
} satisfies MessageTree;
