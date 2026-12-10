import { formalizationKind, type AssetCategory, type SaleBasis } from '@jso/shared';

export type DealStatus =
  | 'AWAITING_SELLER'
  | 'SELLER_SILENT'
  | 'NOTARY_PENDING'
  | 'COMPLETION_PENDING'
  | 'BUYER_DEFAULT_REVIEW'
  | 'COMPLETED'
  | 'SELLER_REFUSED'
  | 'SELLER_BANNED_SILENCE'
  | 'BUYER_DEFAULTED';

export const DEAL_OPEN: DealStatus[] = ['AWAITING_SELLER', 'SELLER_SILENT', 'NOTARY_PENDING', 'BUYER_DEFAULT_REVIEW', 'COMPLETION_PENDING'];

/** Status text; NOTARY_PENDING is named after the kind of asset (docs/08 §1.5). */
export const dealStatusKey = (status: DealStatus, category: AssetCategory = 'APARTMENT') =>
  status === 'NOTARY_PENDING' ? `deal.step.formalization.${formalizationKind(category)}` : `deal.status.${status}`;

export const dealTone = {
  AWAITING_SELLER: 'yellow',
  SELLER_SILENT: 'red',
  NOTARY_PENDING: 'blue',
  COMPLETION_PENDING: 'blue',
  BUYER_DEFAULT_REVIEW: 'yellow',
  COMPLETED: 'green',
  SELLER_REFUSED: 'red',
  SELLER_BANNED_SILENCE: 'red',
  BUYER_DEFAULTED: 'red',
} as const;

export interface AdminDealBase {
  id: string;
  lotId: string;
  auctionId: string;
  lotTitle: string;
  /** Kind of asset: the formalization step is «у нотариуса» only for real estate. */
  category: AssetCategory;
  /** Stage 12: the basis of sale and the selling bank (null — not a bank). */
  saleBasis?: SaleBasis;
  sellerBank?: string | null;
  city: string;
  priceTenge: number;
  attemptNo: number;
  status: DealStatus;
  closed: boolean;
  sellerDeadlineAt: string;
  sellerBanAt: string;
  notaryDeadlineAt: string | null;
  meeting: { at: string; notary: string; address: string; note?: string } | null;
  reviewReason: string | null;
  sellerConfirmed: boolean;
  buyerConfirmed: boolean;
  closedAt: string | null;
  createdAt: string;
}

export interface BoardDeal extends AdminDealBase {
  buyer: string;
  seller: string;
  pendingApproval: boolean;
  offerExpiresAt: string | null;
}

export interface Board {
  serverTime: string;
  deals: BoardDeal[];
  tasks: Array<{ id: string; type: string; dealId: string | null; lotId: string | null; lotTitle: string; createdAt: string }>;
}

interface Person {
  userId?: string;
  fullName?: string;
  maskedIin?: string | null;
  phone?: string | null;
  status?: string;
}

export interface AdminDeal extends AdminDealBase {
  serverTime: string;
  money: {
    depositTiyn: number | null;
    feeBp: number;
    feeTiyn: number;
    /** The seller's entry fee counted towards the fee, and the split of the fee (docs/08 §2.3). */
    listingFeeTiyn: number | null;
    feeFromListingTiyn: number | null;
    feeFromDepositTiyn: number | null;
    listingReturnedTiyn: number | null;
    sellerNetTiyn: number | null;
    feeDebtTiyn: number | null;
    feeDebtPaid: boolean;
    remainderTiyn: number | null;
    /** The seller refused or stayed silent: the kept entry fee and the winner's share of it. */
    listingFeeForfeitedTiyn: number | null;
    compensationTiyn: number | null;
    /** Stage 16 (docs/09 §3.4): «гарантийный взнос + аванс покупателя − комиссия». */
    settlement?: { listingTiyn: number; advanceTiyn: number; feeTiyn: number; toSellerTiyn: number; debtTiyn: number } | null;
  };
  /** Stage 16 (docs/09 §3.6): the default notary and the term of the deal. */
  defaultNotary?: { name: string; address: string; phone: string; hours: string; mapUrl: string; note: string } | null;
  notaryDays?: number;
  buyer: Person & { pseudonymNo: number | null; participationStatus: string | null };
  seller: Person & { company: string | null };
  buyerRefusedAt: string | null;
  adminReviewNote: string | null;
  approvals: Array<{
    id: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
    reason: string;
    payload: { percent: number; banUntil: string | null; penaltyTiyn: string; refundTiyn: string };
    requestedBy: string;
    requestedByName: string;
    approvedByName: string;
    decisionNote: string | null;
    createdAt: string;
    decidedAt: string | null;
  }>;
  penalty: { percent: number; amountTiyn: number; toSellerTiyn: number; toPlatformTiyn: number; refundTiyn: number; reason: string } | null;
  offer: { id: string; status: 'SENT' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED'; priceTenge: number; expiresAt: string; userName: string; newDealId: string | null } | null;
  incidents: Array<{ id: string; type: string; subjectType: string; createdAt: string }>;
  tasks: string[];
  timeline: Array<{ id: string; at: string; action: string; actor: string; reason: string | null }>;
}

/** The deadline the deal is waiting for now (what the demo «skip» button moves). */
export function nextDeadline(d: AdminDealBase & { offerExpiresAt?: string | null }): string | null {
  if (d.status === 'AWAITING_SELLER') return d.sellerDeadlineAt;
  if (d.status === 'SELLER_SILENT') return d.sellerBanAt;
  if (d.status === 'NOTARY_PENDING') return d.notaryDeadlineAt;
  if (d.status === 'BUYER_DEFAULTED') return d.offerExpiresAt ?? null;
  return null;
}
