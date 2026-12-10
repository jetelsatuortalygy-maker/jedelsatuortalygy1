import { Injectable } from '@nestjs/common';
import { formatTiyn } from '@jso/shared';
import { PrismaService, type Db } from '../../common/db/prisma.service';
import { DomainError } from '../../common/errors/domain-error';
import { ConfirmationService, type CodeProof } from '../deals/confirmation.service';
import { LegalService } from '../legal/legal.service';
import { ListingFeeService } from './listing-fee.service';
import { ParticipationService, titleOf } from './participation.service';

/** The SMS code accepts the terms of an advance (auction) or of a guarantee deposit (lot), or pays from the balance. */
type Target = { kind: 'auction'; auctionId: string } | { kind: 'lot'; lotId: string } | { kind: 'participation'; participationId: string };

/**
 * «До ТОО» (docs/09 §1.2, §2.5): the terms of the advance and of the seller's guarantee deposit are accepted by an SMS
 * code that names the amount and the lot; paying from the balance is confirmed the same way. The consumed code and
 * the masked number are stored with the consent as its proof.
 */
@Injectable()
export class PaymentTermsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly confirmations: ConfirmationService,
    private readonly legal: LegalService,
    private readonly participations: ParticipationService,
    private readonly fees: ListingFeeService,
  ) {}

  private ref(t: Target): string {
    return t.kind === 'auction' ? `auction:${t.auctionId}` : t.kind === 'lot' ? `lot:${t.lotId}` : `participation:${t.participationId}`;
  }

  /** Amount and title the SMS names; also the owner check (a stranger's lot or participation is 404). */
  private async describe(userId: string, t: Target): Promise<{ amountTiyn: bigint; title: string }> {
    if (t.kind === 'auction') {
      const a = await this.participations.auctionWithLot(t.auctionId);
      return { amountTiyn: a.lot.depositTiyn ?? 0n, title: titleOf(a.lot.translations) };
    }
    if (t.kind === 'participation') {
      const p = await this.prisma.participation.findUnique({ where: { id: t.participationId } });
      if (!p || p.userId !== userId) throw new DomainError('NOT_FOUND', 404);
      const a = await this.participations.auctionWithLot(p.auctionId);
      return { amountTiyn: p.depositTiyn, title: titleOf(a.lot.translations) };
    }
    const lot = await this.prisma.lot.findUnique({ where: { id: t.lotId }, include: { translations: true } });
    if (!lot || lot.sellerUserId !== userId) throw new DomainError('NOT_FOUND', 404);
    const view = await this.fees.view(this.prisma, lot);
    return { amountTiyn: view.amountTiyn, title: titleOf(lot.translations) };
  }

  /**
   * Sends the code that accepts the terms (advance: `auction`, guarantee deposit: `lot`). `fromBalance`: the same code
   * also pays the advance from the balance right after the application, so the SMS says so (one code, not two).
   */
  async requestTermsCode(userId: string, t: Extract<Target, { kind: 'auction' | 'lot' }>, fromBalance = false) {
    const d = await this.describe(userId, t);
    return this.confirmations.request(userId, 'ACCEPT_TERMS', this.ref(t), {
      textKey: fromBalance ? 'sms.OTP_PAY_FROM_BALANCE' : t.kind === 'auction' ? 'sms.OTP_ACCEPT_ADVANCE' : 'sms.OTP_ACCEPT_GUARANTEE',
      vars: { amount: formatTiyn(d.amountTiyn), title: d.title },
    });
  }

  consumeTermsCode(userId: string, t: Extract<Target, { kind: 'auction' | 'lot' }>, code: string | undefined): Promise<CodeProof> {
    if (!code) throw new DomainError('TERMS_CODE_REQUIRED', 400);
    return this.confirmations.consume(userId, 'ACCEPT_TERMS', this.ref(t), code);
  }

  /** Sends the code that pays the whole amount from the balance (and accepts the terms again). */
  async requestBalanceCode(userId: string, t: Extract<Target, { kind: 'participation' | 'lot' }>) {
    const d = await this.describe(userId, t);
    return this.confirmations.request(userId, 'PAY_FROM_BALANCE', this.ref(t), {
      textKey: 'sms.OTP_PAY_FROM_BALANCE',
      vars: { amount: formatTiyn(d.amountTiyn), title: d.title },
    });
  }

  consumeBalanceCode(userId: string, t: Extract<Target, { kind: 'participation' | 'lot' }>, code: string): Promise<CodeProof> {
    return this.confirmations.consume(userId, 'PAY_FROM_BALANCE', this.ref(t), code);
  }

  /** The seller's consent to the guarantee deposit terms (SELLER_AGREEMENT), with the code as its proof. */
  async recordSellerConsent(db: Db, userId: string, proof: CodeProof, lang: string, ip: string): Promise<void> {
    const version = await this.legal.currentVersion('SELLER_AGREEMENT');
    await db.consent.create({
      data: { userId, documentType: 'SELLER_AGREEMENT', version, lang, ip, method: 'SMS_CODE', otpCodeId: proof.otpCodeId, phoneMasked: proof.phoneMasked },
    });
  }

  /** The buyer's consent to the advance terms given again by the balance code. */
  async recordBuyerConsent(db: Db, userId: string, proof: CodeProof, lang: string, ip: string): Promise<void> {
    const version = await this.legal.currentVersion('DEPOSIT_TERMS');
    await db.consent.create({
      data: { userId, documentType: 'DEPOSIT_TERMS', version, lang, ip, method: 'SMS_CODE', otpCodeId: proof.otpCodeId, phoneMasked: proof.phoneMasked },
    });
  }
}
