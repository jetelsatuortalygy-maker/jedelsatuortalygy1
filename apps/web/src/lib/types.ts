export interface AuctionView {
  id: string;
  status: 'SCHEDULED' | 'WAIT_FIRST_BID' | 'ACTIVE' | 'PAUSED' | 'FINISHED' | 'UNSOLD' | 'WITHDRAWN';
  startsAt: string;
  firstBidDeadlineAt: string;
  endsAt: string | null;
  startPriceTenge: number;
  currentPriceTenge: number | null;
  bidsCount: number;
  cancelReason: string | null;
}

export interface PublicFields {
  city: string | null;
  addressPublic: string | null;
  areaM2: string | null;
  rooms: number | null;
  floor: number | null;
  floorsTotal: number | null;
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
  name: string;
  mime: string;
  url: string;
  previewUrl: string | null;
}

export interface SellerLot {
  id: string;
  status: string;
  cadastralNumber: string;
  city: string;
  addressFull: string;
  addressPublic: string;
  areaM2: string;
  rooms: number;
  floor: number;
  floorsTotal: number;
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
  files: FileRef[];
}

export interface SellerLotRow {
  id: string;
  status: string;
  title: string;
  city: string;
  rooms: number;
  areaM2: string;
  proposedBaseTenge: number;
  startPriceTenge: number | null;
  rejectionReason: string | null;
  auction: AuctionView | null;
  updatedAt: string;
}

export interface ParticipationView {
  id: string;
  status: 'PENDING_PAYMENT' | 'ADMITTED' | 'REJECTED' | 'REFUNDED' | 'HELD_RUNNER_UP' | 'APPLIED_TO_DEAL' | 'FORFEITED';
  pseudonymNo: number | null;
  pseudonym: string | null;
  admittedAt: string | null;
  reason: string | null;
  depositTiyn: number;
}

export interface ParticipationState {
  auctionId: string;
  lotId: string;
  lotTitle: string;
  startsAt: string;
  auctionStatus: string;
  depositTiyn: number;
  admissionOpen: boolean;
  blocked: string | null;
  documents: Array<{ type: string; version: number; title: string }>;
  participation: ParticipationView | null;
  payment: { id: string; status: string; redirectUrl: string | null } | null;
  refund: { id: string; status: string; amountTiyn: number } | null;
}

export interface MyParticipation extends ParticipationView {
  auctionId: string;
  lotId: string;
  lotTitle: string;
  startsAt: string;
  auctionStatus: string;
  refundStatus: string | null;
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
  items: Array<{ id: string; at: string; type: string; account: string; amountTiyn: number; lotId: string | null; lotTitle: string; refundStatus: string | null }>;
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
    sellerNetTiyn: number | null;
    feeDebtTiyn: number | null;
    feeDebtPaid: boolean;
    remainderTiyn: number | null;
  };
  counterparty: { fullName: string; phone: string | null; company: string | null } | null;
  sellerFrozen: boolean;
  penalty: { percent: number; amountTiyn: number; toSellerTiyn: number | null; refundTiyn: number | null } | null;
  nextOffer: { status: string; expiresAt: string } | null;
}
