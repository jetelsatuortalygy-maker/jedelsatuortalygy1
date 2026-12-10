import type { PrismaClient } from '@prisma/client';
import { DEFAULT_LISTING_FEE, listingFeeAmountTiyn, listingFeeInPostings, type AssetCategory } from '@jso/shared';
import type { Db } from '../common/db/prisma.service';
import { postEntry } from '../modules/ledger/ledger.core';

/**
 * The seller's entry fee of a seeded lot, paid exactly as after a real card payment (docs/08 §2): a paid simulator
 * payment, the simulator's own record (so a refund works like any other), the LISTING_FEE_IN entry that freezes the
 * money under the fee, and the PAID fee row. `tag` keeps the provider ids unique per lot.
 */
export async function seedPaidListingFee(
  db: Db | PrismaClient,
  o: { lotId: string; sellerId: string; category: AssetCategory; tag: string; paidAt: Date },
): Promise<{ feeId: string; paymentId: string; amountTiyn: bigint }> {
  const run = async (tx: Db) => {
    const amountTiyn = listingFeeAmountTiyn(o.category, DEFAULT_LISTING_FEE);
    const fee = await tx.listingFee.create({ data: { lotId: o.lotId, userId: o.sellerId, amountTiyn, status: 'PENDING' } });
    const providerPaymentId = `sim_pay_seed_fee_${o.tag}`;
    const pay = await tx.payment.create({
      data: {
        userId: o.sellerId,
        purpose: 'LISTING_FEE',
        listingFeeId: fee.id,
        provider: 'simulator',
        providerPaymentId,
        amountTiyn,
        paidTiyn: amountTiyn,
        status: 'PAID',
        rawStatus: 'seed',
        paidAt: o.paidAt,
      },
    });
    await tx.demoPspOperation.create({ data: { id: providerPaymentId, kind: 'PAYMENT', orderId: pay.id, amountTiyn, description: 'Демо: гарантийный взнос', status: 'PAID' } });
    await postEntry(tx, {
      type: 'LISTING_FEE_IN',
      refType: 'listing_fee',
      refId: fee.id,
      idempotencyKey: `listing-fee-in:${pay.id}`,
      createdBy: o.sellerId,
      memo: 'Демо-данные',
      postings: listingFeeInPostings(o.sellerId, fee.id, amountTiyn),
    });
    await tx.listingFee.update({ where: { id: fee.id }, data: { status: 'PAID', paidAt: o.paidAt } });
    await tx.auditEvent.create({
      data: { actorUserId: o.sellerId, action: 'LISTING_FEE_PAID', targetType: 'listing_fee', targetId: fee.id, dataJson: { lotId: o.lotId, paymentId: pay.id, seed: true } },
    });
    return { feeId: fee.id, paymentId: pay.id, amountTiyn };
  };
  return '$transaction' in db ? (db as PrismaClient).$transaction((tx) => run(tx)) : run(db);
}
