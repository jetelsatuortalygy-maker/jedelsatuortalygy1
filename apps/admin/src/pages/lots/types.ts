import type { AssetCategory, AuctionSettings, DepositMode, SaleBasis } from '@jso/shared';

export interface AdminAuction {
  id: string;
  status: string;
  /** Start of the live session. */
  startsAt: string;
  firstBidDeadlineAt: string;
  basePriceTenge: number;
  startPriceTenge: number;
  currentPriceTenge: number | null;
  bidsCount: number;
  cancelReason: string | null;
  /** Stage 11 (docs/08 §3): the stop of applications, the descent, the quorum. */
  admissionClosesAt: string;
  dutch: { startsAt: string; closesAt: string; steps: number; startPriceBp: number } | null;
  dutchFixed: { priceTenge: number; at: string } | null;
  quorumMin: number;
  admittedCount: number | null;
}

export interface AdminLot {
  id: string;
  status: string;
  category: AssetCategory;
  city: string;
  addressFull: string;
  addressPublic: string;
  /** All attributes, private ones included. */
  attrs: Record<string, unknown>;
  assetId: string;
  previousLots: number;
  proposedBaseTenge: number;
  approvedBaseTenge: number | null;
  startPriceTenge: number | null;
  depositTiyn: number | null;
  selfAdvertising: boolean;
  feePercentBp: number;
  cardVersion: number;
  rulesVersion: number;
  sourceLang: string;
  visibleFields: string[];
  /** What may be shown in the catalog for this kind: place + non-private fields. */
  publicFields: string[];
  /** Required document types without a file. */
  missingDocs: string[];
  rejectionReason: string | null;
  submittedAt: string | null;
  publishedAt: string | null;
  withdrawRequestedAt: string | null;
  withdrawRequestReason: string | null;
  seller: {
    id: string;
    fullName: string;
    maskedIin: string | null;
    status: string;
    org: { id: string; name: string; maskedBin: string; kind?: 'COMPANY' | 'BANK'; bankLicenseNo?: string | null } | null;
  };
  /** Stage 12: the basis of sale, its checklist items (added to the category's), every document type of the lot. */
  saleBasis: SaleBasis;
  saleBasisChecklist: Array<{ id: string; ru: string; kk: string; en: string; zh: string; checked: boolean }>;
  docTypes: Array<{ type: string; required: boolean }>;
  quarantine: { endsAt: string; reason: string } | null;
  translations: Array<{ lang: string; title: string; description: string; source: boolean }>;
  checklist: Array<{ id: string; ru: string; kk: string; en: string; zh: string; checked: boolean }>;
  /** `selfAdsEnabled`: the 2% choice is available only while the owner keeps it on (docs/08 §2.4). */
  pricing: {
    startPriceBp: number;
    depositBp: number;
    feeBp: number;
    feeSelfAdsBp: number;
    selfAdsEnabled: boolean;
    depositMode: DepositMode;
    depositFixedTenge: number;
    depositFixedByCategory: Partial<Record<AssetCategory, number>>;
    depositMaxBpOfStart: number;
  };
  listingFee: AdminListingFee;
  /** Defaults of the publication form (`platform_settings.auction`). */
  auctionDefaults: AuctionSettings;
  auction: AdminAuction | null;
  files: Array<{ id: string; kind: string; docType: string | null; name: string; mime: string; url: string; previewUrl: string | null }>;
}

/** The seller's entry fee of a lot (docs/08 §2). */
export interface AdminListingFee {
  id: string | null;
  required: boolean;
  amountTiyn: number;
  status: 'NONE' | 'PENDING' | 'PAID' | 'WAIVED' | 'REFUNDED' | 'APPLIED' | 'FORFEITED' | 'TRANSFERRED';
  payable: boolean;
  refundable: boolean;
  /** «Вернуть взнос продавца» by an administrator: PAID and no auction depends on it (S146). */
  adminRefundable?: boolean;
  waiveReason: string | null;
  paidAt: string | null;
  settledAt: string | null;
  settleReason: string | null;
  compensationTiyn: number;
  carriedFromLotId: string | null;
  payment: { id: string; status: string; redirectUrl: string | null } | null;
  refund: { id: string; status: string; amountTiyn: number } | null;
}

/** The fee is settled for moderation and publication: paid, waived or not charged at all. */
export const feeSettled = (f: AdminListingFee) => f.status === 'PAID' || f.status === 'WAIVED' || (f.status === 'NONE' && !f.required);

export const feeTone = (s: string) =>
  (({ NONE: 'yellow', PENDING: 'yellow', PAID: 'green', WAIVED: 'gray', REFUNDED: 'gray', APPLIED: 'purple', FORFEITED: 'red', TRANSFERRED: 'blue' }) as const)[s as 'NONE'] ?? 'gray';

export interface AdminLotRow {
  id: string;
  status: string;
  title: string;
  category: AssetCategory;
  city: string;
  attrs: Record<string, unknown>;
  sellerName: string;
  /** Stage 12: the basis of sale and the bank that sells (null — not a bank). */
  saleBasis?: SaleBasis;
  bank?: string | null;
  proposedBaseTenge: number;
  startPriceTenge: number | null;
  withdrawRequestedAt: string | null;
  auction: AdminAuction | null;
  updatedAt: string;
}

export const lotTone = (s: string) =>
  (({ DRAFT: 'gray', SUBMITTED: 'blue', NEEDS_CHANGES: 'yellow', APPROVED: 'blue', PUBLISHED: 'green', CLOSED: 'gray', REJECTED: 'red', WITHDRAWN: 'red' }) as const)[
    s as 'DRAFT'
  ] ?? 'gray';
