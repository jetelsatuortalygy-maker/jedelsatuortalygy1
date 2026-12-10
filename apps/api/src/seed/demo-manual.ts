import type { Prisma, PrismaClient } from '@prisma/client';
import { paymentRequisitesSchema, requisitesFilled, type PaymentRequisites } from '@jso/shared';

/**
 * Demo recipient requisites for payments by transfer (stage 15, docs/05). Clearly marked: the payment page shows
 * «Демо-реквизиты, не переводите деньги». The IBAN is the format example from the IBAN registry, not a real account.
 * Written only when the requisites are still the foundation placeholders: real requisites entered in the admin
 * (owner + second administrator) are never overwritten. Production runs only the foundation seed, never this one.
 */
export const DEMO_PAYMENT_REQUISITES: PaymentRequisites = paymentRequisitesSchema.parse({
  recipient: 'ДЕМО-ПОЛУЧАТЕЛЬ (пример, не переводите деньги)',
  iinBin: '000000000000',
  bank: 'ДЕМО-БАНК (пример)',
  iban: 'KZ86125KZT5004100100',
  bik: 'DEMOKZKA',
  kbe: '17',
  kaspiPhone: null,
  purposeTemplate: 'Оплата по оферте ЖСО, код {code}',
  demo: true,
});

export async function seedDemoManualPayments(prisma: PrismaClient): Promise<void> {
  const row = await prisma.operatorSetting.findUnique({ where: { key: 'paymentRequisites' } });
  if (row && requisitesFilled(row.valueJson)) return;
  const valueJson = DEMO_PAYMENT_REQUISITES as unknown as Prisma.InputJsonValue;
  await prisma.operatorSetting.upsert({
    where: { key: 'paymentRequisites' },
    create: { key: 'paymentRequisites', valueJson },
    update: { valueJson },
  });
}
