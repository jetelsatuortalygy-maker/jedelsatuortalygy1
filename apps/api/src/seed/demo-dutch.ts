import type { PrismaClient } from '@prisma/client';
import { DEFAULT_AUCTION_SETTINGS } from '@jso/shared';
import { admitDemoBuyers } from './demo-wallet';
import { DEMO_CADASTRAL } from './demo-lots';

const HOUR = 3_600_000;

/**
 * Stage 11 demo (docs/05, guide §8): the main demo flat (Samal-2) is on the price descent — it started a day ago,
 * applications stop in 36 h, the live session starts in 48 h. Buyers 1, 2, 3 (seedDemoWallet) and 5, 6 are admitted,
 * so the quorum of 5 is collected; buyer 4 («новый») pays the deposit by himself, buyer 7 is spare.
 * Idempotent: touches the auction only while it is still the untouched seed auction (no descent, no bids).
 */
export async function seedDemoDutch(prisma: PrismaClient, ids: Record<string, string>): Promise<void> {
  const asset = await prisma.asset.findFirst({ where: { category: 'APARTMENT', registryKey: DEMO_CADASTRAL.published } });
  const lot = asset ? await prisma.lot.findFirst({ where: { assetId: asset.id, status: 'PUBLISHED' }, include: { auction: true } }) : null;
  const a = lot?.auction;
  if (!lot || !a || a.status !== 'SCHEDULED' || a.dutchStartsAt !== null || a.bidsCount > 0) return;

  const now = Date.now();
  const startsAt = new Date(now + 48 * HOUR);
  await prisma.auction.update({
    where: { id: a.id },
    data: {
      status: 'DUTCH',
      dutchStartsAt: new Date(now - 24 * HOUR),
      dutchSteps: DEFAULT_AUCTION_SETTINGS.dutchSteps,
      admissionClosesAt: new Date(now + 36 * HOUR),
      quorumMin: DEFAULT_AUCTION_SETTINGS.quorumMin,
      startsAt,
      firstBidDeadlineAt: new Date(startsAt.getTime() + 30 * 60_000),
      version: { increment: 1 },
    },
  });
  const taken = await prisma.participation.findMany({ where: { auctionId: a.id }, select: { userId: true, pseudonymNo: true } });
  const takenUsers = new Set(taken.map((p) => p.userId));
  const buyers = ['buyer5', 'buyer6'].filter((k) => ids[k] && !takenUsers.has(ids[k]!));
  const firstPseudonymNo = Math.max(0, ...taken.map((p) => p.pseudonymNo ?? 0)) + 1;
  await admitDemoBuyers(prisma, ids, { auctionId: a.id, depositTiyn: lot.depositTiyn!, buyers, tag: '', now, firstPseudonymNo });
}
