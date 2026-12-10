import type { AssetCategory, SaleBasis } from '@jso/shared';
import type { AuctionStatus } from '@jso/ui';

export interface AuctionView {
  id: string;
  status: AuctionStatus;
  /** Start of the live session. */
  startsAt: string;
  firstBidDeadlineAt: string;
  endsAt: string | null;
  basePriceTenge: number;
  startPriceTenge: number;
  currentPriceTenge: number | null;
  bidsCount: number;
  cancelReason: string | null;
  /** Stop of applications (stage 11). */
  admissionClosesAt: string;
  dutch: { startsAt: string; closesAt: string; steps: number; startPriceBp: number; frozen?: { at: string; level: number } | null } | null;
  dutchFixed: { priceTenge: number; at: string } | null;
  quorumMin: number;
  admittedCount: number | null;
  /** Stage 16: moved for want of a quorum or by an administrator (docs/09 §3.6); null — never postponed. */
  postponed?: PostponedInfo | null;
}

export interface PostponedInfo {
  count: number;
  max: number;
  originalStartsAt: string;
}

/** Stage 16: «Выйти и вернуть аванс» — allowed now, or why not (the server checks again). */
export interface ExitInfo {
  allowed: boolean;
  reason: 'NOT_ADMITTED' | 'EXIT_NOT_ALLOWED' | 'DUTCH_FIX_BINDING' | null;
}

/** Stage 16: the default notary from the operator settings (docs/09 §3.5). */
export interface NotaryInfo {
  name: string;
  address: string;
  phone: string;
  hours: string;
  mapUrl: string;
  note: string;
}

/** Stage 16: the company on the site (operator setting `company`, docs/09 §3.8). */
export interface CompanyInfo {
  name: string;
  address: string;
  phone: string;
  email: string;
  hours: string;
  whatsapp: string;
  telegram: string;
  mapUrl: string;
  about: Record<'ru' | 'kk' | 'en' | 'zh', string>;
  status: Record<'ru' | 'kk' | 'en' | 'zh', string>;
}

/** GET /operator — only the public keys. */
export interface OperatorPublic {
  company?: Partial<CompanyInfo>;
  support?: { phone?: string; email?: string; hours?: string };
  legalName?: string;
  bin?: string;
  address?: string;
  notary?: Partial<NotaryInfo>;
}

/** Public part of a card: private attributes and the ones the moderator hid are absent from `attrs`. */
export interface PublicFields {
  category: AssetCategory;
  city: string | null;
  addressPublic: string | null;
  attrs: Record<string, unknown>;
  /** Stage 12: basis of the sale; the bank's name is public, any other seller stays anonymous (`null`). */
  saleBasis?: SaleBasis;
  seller?: PublicSeller | null;
}

export interface PublicSeller {
  kind: 'BANK';
  name: string;
}

export interface CatalogItem extends PublicFields {
  id: string;
  title: string;
  startPriceTenge: number;
  depositTiyn: number;
  auction: AuctionView | null;
  cover: { id: string; url: string; previewUrl: string | null } | null;
}

export interface LotCard extends PublicFields {
  id: string;
  status: string;
  title: string;
  description: string;
  lang: string;
  approvedBaseTenge: number;
  startPriceTenge: number;
  depositTiyn: number;
  cardVersion: number;
  rulesVersion: number;
  auction: AuctionView | null;
  photos: Array<{ id: string; url: string; previewUrl: string | null }>;
}

export interface FileRef {
  id: string;
  kind: string;
  /** Document type from `ASSET_DOCS[category]`; null for photos. */
  docType: string | null;
  name: string;
  mime: string;
  url: string;
  previewUrl: string | null;
}

export interface SellerLot {
  id: string;
  status: string;
  category: AssetCategory;
  city: string;
  addressFull: string;
  addressPublic: string;
  /** Every attribute of the card, private ones too (the seller's own lot). */
  attrs: Record<string, unknown>;
  proposedBaseTenge: number;
  approvedBaseTenge: number | null;
  startPriceTenge: number | null;
  depositTiyn: number | null;
  selfAdvertising: boolean;
  feePercentBp: number;
  sourceLang: string;
  title: string;
  description: string;
  rejectionReason: string | null;
  withdrawRequestedAt: string | null;
  auction: AuctionView | null;
  /** Required document types without a file yet. */
  missingDocs: string[];
  files: FileRef[];
  listingFee: ListingFeeView;
  /** Stage 12: basis of the sale, the lot's document types (category + basis), the organization it is sold for. */
  saleBasis: SaleBasis;
  docTypes: Array<{ type: string; required: boolean }>;
  sellerOrgId: string | null;
}

/** The seller's entry fee of a lot (docs/08 §2). */
export interface ListingFeeView {
  id: string | null;
  /** The lot needs a fee: false when waived or not charged by the settings. */
  required: boolean;
  amountTiyn: number;
  status: 'NONE' | 'PENDING' | 'PAID' | 'WAIVED' | 'REFUNDED' | 'APPLIED' | 'FORFEITED' | 'TRANSFERRED';
  payable: boolean;
  refundable: boolean;
  waiveReason: string | null;
  paidAt: string | null;
  settledAt: string | null;
  settleReason: string | null;
  compensationTiyn: number;
  carriedFromLotId: string | null;
  payment: PaymentRef | null;
  refund: RefundRef | null;
  /** Stage 15: the seller's available balance (the deposit can be paid from it). */
  availableTiyn?: number;
}

/** GET /rules: the platform's public numbers (always from the settings, never hardcoded). */
export interface PublicRules {
  pricing: {
    startPriceBp: number;
    bidStepBp: number;
    depositBp: number;
    feeBp: number;
    feeSelfAdsBp: number;
    selfAdsEnabled: boolean;
    /** Stage 16: a fixed advance (by kind of asset, capped by a share of the start) or the old percent. */
    depositMode?: 'FIXED' | 'PERCENT';
    depositFixedTenge?: number;
    depositFixedByCategory?: Partial<Record<AssetCategory, number>>;
    depositMaxBpOfStart?: number;
  };
  deadlines: { sellerAnswerHours: number; sellerBanHours: number; notaryDays: number; quarantineMonths: number; bidTimerSeconds: number };
  buyerFeeBp: number;
  listingFee: { enabled: boolean; defaultTenge: number; byCategory: Partial<Record<AssetCategory, number>> };
  /** Defaults for new lots: quorum, descent steps, the stop of applications (hours before the session). */
  auction: {
    quorumMin: number;
    dutchEnabled: boolean;
    dutchSteps: number;
    admissionStopHours: number;
    /** Stage 16: without a quorum the auction moves by `postponeDays` (at most `maxPostpones` times) or is cancelled. */
    noQuorumAction?: 'POSTPONE' | 'CANCEL';
    postponeDays?: number;
    maxPostpones?: number;
  };
}

export interface SellerLotRow {
  id: string;
  status: string;
  title: string;
  category: AssetCategory;
  city: string;
  attrs: Record<string, unknown>;
  proposedBaseTenge: number;
  startPriceTenge: number | null;
  rejectionReason: string | null;
  auction: AuctionView | null;
  updatedAt: string;
  saleBasis?: SaleBasis;
  sellerOrgId?: string | null;
}

/** GET /me/seller/portfolio — the summary of an organization's lots (stage 12). */
export interface SellerPortfolio {
  organization: { id: string; name: string; kind: 'COMPANY' | 'BANK' };
  byStatus: Record<string, number>;
  baseTotalTenge: number;
  soldTotalTenge: number;
  soldCount: number;
  dealsOpen: number;
}

export interface ParticipationView {
  id: string;
  status: 'PENDING_PAYMENT' | 'ADMITTED' | 'REJECTED' | 'REFUNDED' | 'HELD_RUNNER_UP' | 'APPLIED_TO_DEAL' | 'FORFEITED';
  pseudonymNo: number | null;
  pseudonym: string | null;
  admittedAt: string | null;
  reason: string | null;
  depositTiyn: number;
  /** Stage 16: left a postponed auction with the advance. */
  exitedAt?: string | null;
}

export interface ParticipationState {
  auctionId: string;
  lotId: string;
  lotTitle: string;
  startsAt: string;
  auctionStatus: string;
  depositTiyn: number;
  admissionOpen: boolean;
  /** Stop of applications; the descent goes on until it (stage 11). */
  admissionClosesAt: string;
  dutch: boolean;
  quorumMin: number;
  startPriceTenge: number;
  blocked: string | null;
  documents: Array<{ type: string; version: number; title: string }>;
  participation: ParticipationView | null;
  payment: PaymentRef | null;
  refund: RefundRef | null;
  /** Stage 15: what the user can pay the advance with right away. */
  availableTiyn: number;
  /** Stage 16: the postponements and whether this participant may leave now. */
  postponed?: PostponedInfo | null;
  exit?: ExitInfo | null;
}

/** Stage 15: the transfer by requisites behind a payment (docs/09 §2.2). */
export interface TransferRef {
  status: 'AWAITING_RECEIPT' | 'ON_REVIEW' | 'CONFIRMED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED' | 'FAILED_ATTEMPTS';
  refCode: string;
  receiptDeadlineAt: string;
  reviewDueAt: string | null;
  rejectReason?: string | null;
}
export interface PaymentRef {
  id: string;
  status: string;
  provider?: string;
  redirectUrl: string | null;
  transfer?: TransferRef | null;
  agreementId?: string | null;
}
export interface RefundRef {
  id: string;
  status: string;
  amountTiyn: number;
  /** SOURCE: back to the card; BALANCE: to the available balance (payment by requisites). */
  destination?: 'SOURCE' | 'BALANCE';
}

/** GET /payments/:id/transfer — the payer's page of a transfer by requisites. */
export interface TransferPage {
  paymentId: string;
  paymentStatus: string;
  purpose: 'DEPOSIT' | 'LISTING_FEE';
  lotId: string;
  lotTitle: string;
  auctionId: string | null;
  amountTiyn: number;
  refCode: string;
  status: TransferRef['status'];
  receiptDeadlineAt: string;
  reviewDueAt: string | null;
  submittedAt: string | null;
  payerName: string | null;
  rejectReason: string | null;
  rejectNote: string | null;
  attempts: number;
  maxAttempts: number;
  reviewHours: number;
  receivedTiyn: number | null;
  requisites: {
    recipient: string;
    iinBin: string;
    bank: string;
    iban: string;
    bik: string;
    kbe: string;
    kaspiPhone: string | null;
    purpose: string;
    demo: boolean;
  } | null;
  operator: { legalName: string; supportPhone: string; supportEmail: string; supportHours: string };
  availableTiyn: number;
  agreement: { id: string; number: string; ready: boolean } | null;
  history: Array<{ no: number; submittedAt: string; decision: string | null; rejectReason: string | null; rejectNote: string | null; decidedAt: string | null }>;
  serverTime: string;
}

export interface AgreementRow {
  id: string;
  number: string;
  kind: 'BUYER_ADVANCE' | 'SELLER_DEPOSIT';
  paymentId: string;
  lotId: string;
  lotTitle: string;
  amountTiyn: number;
  ready: boolean;
  createdAt: string;
}

export interface MyParticipation extends ParticipationView {
  auctionId: string;
  lotId: string;
  lotTitle: string;
  startsAt: string;
  admissionClosesAt: string;
  auctionStatus: string;
  refundStatus: string | null;
  postponed?: PostponedInfo | null;
  exit?: ExitInfo;
}

export interface WalletView {
  availableTiyn: number;
  frozenTiyn: number;
  holds: Array<{ holdRef: string; amountTiyn: number; kind: string; lotId: string | null; lotTitle: string; status: string; pseudonym: string | null }>;
}

export interface WalletEntries {
  total: number;
  page: number;
  pageSize: number;
  items: Array<{
    id: string;
    at: string;
    type: string;
    account: string;
    amountTiyn: number;
    lotId: string | null;
    lotTitle: string;
    refundStatus: string | null;
    /** Stage 15: BALANCE — the refund went to the available balance. */
    refundDestination?: string | null;
    kind: string | null;
  }>;
}

// ───────── stage 6: deals ─────────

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

export interface DealBase {
  id: string;
  lotId: string;
  auctionId: string;
  lotTitle: string;
  /** Labels of the formalization step: notary for real estate, «оформление сделки» for other assets. */
  category: AssetCategory;
  city: string;
  addressPublic: string;
  priceTenge: number;
  attemptNo: number;
  status: DealStatus;
  closed: boolean;
  role: 'SELLER' | 'BUYER';
  sellerDeadlineAt: string;
  sellerBanAt: string;
  notaryDeadlineAt: string | null;
  meeting: { at: string; notary: string; address: string; note: string } | null;
  reviewReason: string | null;
  sellerConfirmed: boolean;
  buyerConfirmed: boolean;
  /** Stage 12: the basis of the sale and the bank that sells (its name is public). */
  saleBasis?: SaleBasis;
  sellerBank?: string | null;
}

export interface BackupOfferView {
  id: string;
  lotId: string;
  lotTitle: string;
  priceTenge: number;
  expiresAt: string;
  status: 'SENT' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';
  newDealId: string | null;
}

export interface MyDeals {
  serverTime: string;
  deals: DealBase[];
  offers: BackupOfferView[];
}

export interface DealView extends DealBase {
  serverTime: string;
  money: {
    depositTiyn: number | null;
    feeBp: number;
    feeTiyn: number;
    /** The seller's entry fee counted towards the fee and how the fee splits (seller only). */
    listingFeeTiyn: number | null;
    feeFromListingTiyn: number | null;
    feeFromDepositTiyn: number | null;
    listingReturnedTiyn: number | null;
    sellerNetTiyn: number | null;
    feeDebtTiyn: number | null;
    feeDebtPaid: boolean;
    remainderTiyn: number | null;
    /** The seller refused or stayed silent: the entry fee kept (seller) and the winner's compensation (buyer). */
    listingFeeForfeitedTiyn: number | null;
    compensationTiyn: number | null;
    /** Stage 16: «гарантийный взнос + аванс покупателя − комиссия» (seller and admin only). */
    settlement?: SettlementView | null;
  };
  /** Stage 16: the default notary and the term of the deal (docs/09 §3.5). */
  defaultNotary?: NotaryInfo | null;
  notaryDays?: number;
  counterparty: { fullName: string; phone: string | null; company: string | null } | null;
  sellerFrozen: boolean;
  penalty: { percent: number; amountTiyn: number; toSellerTiyn: number | null; refundTiyn: number | null } | null;
  nextOffer: { status: string; expiresAt: string } | null;
}

/** Stage 16 (docs/09 §3.4): what the seller gets or still pays at the notary. */
export interface SettlementView {
  listingTiyn: number;
  advanceTiyn: number;
  feeTiyn: number;
  toSellerTiyn: number;
  debtTiyn: number;
}
