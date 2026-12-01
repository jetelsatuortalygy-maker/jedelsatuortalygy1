export interface AdminAuction {
  id: string;
  status: string;
  startsAt: string;
  firstBidDeadlineAt: string;
  startPriceTenge: number;
  bidsCount: number;
  cancelReason: string | null;
}

export interface AdminLot {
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
  rejectionReason: string | null;
  submittedAt: string | null;
  publishedAt: string | null;
  withdrawRequestedAt: string | null;
  withdrawRequestReason: string | null;
  seller: { id: string; fullName: string; maskedIin: string | null; status: string; org: { id: string; name: string; maskedBin: string } | null };
  quarantine: { endsAt: string; reason: string } | null;
  translations: Array<{ lang: string; title: string; description: string; source: boolean }>;
  checklist: Array<{ id: string; ru: string; kk: string; en: string; zh: string; checked: boolean }>;
  pricing: { startPriceBp: number; depositBp: number; feeBp: number; feeSelfAdsBp: number };
  auction: AdminAuction | null;
  files: Array<{ id: string; kind: string; name: string; mime: string; url: string; previewUrl: string | null }>;
}

export interface AdminLotRow {
  id: string;
  status: string;
  title: string;
  city: string;
  rooms: number;
  sellerName: string;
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
