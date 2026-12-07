import type { AssetCategory } from '@jso/shared';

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
  seller: { id: string; fullName: string; maskedIin: string | null; status: string; org: { id: string; name: string; maskedBin: string } | null };
  quarantine: { endsAt: string; reason: string } | null;
  translations: Array<{ lang: string; title: string; description: string; source: boolean }>;
  checklist: Array<{ id: string; ru: string; kk: string; en: string; zh: string; checked: boolean }>;
  pricing: { startPriceBp: number; depositBp: number; feeBp: number; feeSelfAdsBp: number };
  auction: AdminAuction | null;
  files: Array<{ id: string; kind: string; docType: string | null; name: string; mime: string; url: string; previewUrl: string | null }>;
}

export interface AdminLotRow {
  id: string;
  status: string;
  title: string;
  category: AssetCategory;
  city: string;
  attrs: Record<string, unknown>;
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
