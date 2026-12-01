export interface AuctionView {
  id: string;
  status: 'SCHEDULED' | 'RUNNING' | 'PAUSED' | 'FINISHED' | 'FAILED' | 'CANCELLED';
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
