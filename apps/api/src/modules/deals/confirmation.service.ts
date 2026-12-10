import { Injectable, Module } from '@nestjs/common';
import type { Lang } from '@jso/shared';
import { PrismaService } from '../../common/db/prisma.service';
import { TxService } from '../../common/db/tx.service';
import { ClockService } from '../../common/clock/clock.service';
import { CryptoService, maskPhone } from '../../common/crypto/crypto.service';
import { DomainError } from '../../common/errors/domain-error';
import { OtpService } from '../auth/otp.service';
import { AccountsModule } from '../accounts.module';

export type ConfirmAction =
  | 'SELLER_REFUSE'
  | 'BUYER_REFUSE'
  | 'PAYOUT'
  | 'CHANGE_PHONE'
  | 'CHANGE_REQUISITES'
  // stage 15: accepting the terms of an advance / guarantee deposit, paying from the balance, the recipient's requisites
  | 'ACCEPT_TERMS'
  | 'PAY_FROM_BALANCE'
  | 'CHANGE_PAYMENT_REQUISITES'
  // stage 16: leaving a postponed auction with the advance back
  | 'EXIT_AUCTION';

/** What proves a consent given by an SMS code (D22): the consumed code and the masked number it went to. */
export interface CodeProof {
  otpCodeId: string | null;
  phoneMasked: string;
}

/**
 * SMS confirmation of a critical action (docs/06 §2). The code is an ordinary one-time code bound to the action
 * and its object: a code issued for one deal does not confirm anything else.
 */
@Injectable()
export class ConfirmationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tx: TxService,
    private readonly clock: ClockService,
    private readonly crypto: CryptoService,
    private readonly otp: OtpService,
  ) {}

  private ref(action: ConfirmAction, objectId: string): string {
    return `${action}:${objectId}`;
  }

  private async phoneOf(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { phones: { where: { isPrimary: true } } } });
    const phone = user.phones[0];
    if (!phone) throw new DomainError('PHONE_REQUIRED', 409);
    return { user, phone };
  }

  /** Sends the code to the user's own phone. */
  async request(
    userId: string,
    action: ConfirmAction,
    objectId: string,
    sms: { textKey?: string; vars?: Record<string, string | number> } = {},
  ): Promise<{ resendAfterSec: number; ttlSec: number }> {
    const { user, phone } = await this.phoneOf(userId);
    return this.tx.run(async (db) => {
      const r = await this.otp.issue(db, {
        phone: this.crypto.decrypt(phone.phoneEnc),
        phoneHash: phone.phoneHash,
        purpose: 'CONFIRM_ACTION',
        lang: user.lang as Lang,
        actionRef: this.ref(action, objectId),
        textKey: sms.textKey,
        vars: sms.vars,
      });
      await db.confirmation.create({
        data: { userId, action, actionRef: objectId, expiresAt: new Date(this.clock.now().getTime() + r.ttlSec * 1000) },
      });
      return r;
    });
  }

  /** Checks and burns the code. Throws OTP_INVALID / OTP_EXPIRED / OTP_LOCKED. Returns the proof of the consent. */
  async consume(userId: string, action: ConfirmAction, objectId: string, code: string): Promise<CodeProof> {
    const { user, phone } = await this.phoneOf(userId);
    const { otpId } = await this.otp.verify({
      phoneHash: phone.phoneHash,
      purpose: 'CONFIRM_ACTION',
      code,
      actionRef: this.ref(action, objectId),
      allowDemoCode: user.demoAccount,
    });
    await this.prisma.confirmation.updateMany({
      where: { userId, action, actionRef: objectId, usedAt: null },
      data: { usedAt: this.clock.now() },
    });
    return { otpCodeId: otpId, phoneMasked: maskPhone(this.crypto.decrypt(phone.phoneEnc)) };
  }
}

/** SMS confirmations of critical actions, shared by deals, payouts and payments (stage 15). */
@Module({ imports: [AccountsModule], providers: [ConfirmationService], exports: [ConfirmationService] })
export class ConfirmationsModule {}
