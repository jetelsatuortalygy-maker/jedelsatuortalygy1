import type { Asset, Auction, File, Lot, LotTranslation } from '@prisma/client';
import { LANGS, isAssetCategory, publicAttrs, type AssetCategory, type Lang } from '@jso/shared';

export type LotWithAll = Lot & { asset: Asset; translations: LotTranslation[]; auction: Auction | null };

/** Translation for a language, falling back to the source text (always present). */
export function pickTranslation(
  translations: LotTranslation[],
  lang: string,
): { title: string; description: string; lang: string } {
  const t =
    translations.find((x) => x.lang === lang) ?? translations.find((x) => x.source) ?? translations[0];
  return { title: t?.title ?? '', description: t?.description ?? '', lang: t?.lang ?? lang };
}

export function translationsComplete(translations: LotTranslation[]): boolean {
  return LANGS.every((l) =>
    translations.some((t) => t.lang === l && t.title.trim().length >= 2 && t.description.trim().length >= 2),
  );
}

/** The card of a lot (its sale cycle): category, place and attributes. The asset row holds only the identity. */
export type LotCard = Pick<Lot, 'category' | 'city' | 'addressPublic' | 'addressFull' | 'attrs'>;

/** Attributes as stored (a jsonb object written only through `assetAttrsSchema`). */
export function attrsOf(lot: Pick<Lot, 'attrs'>): Record<string, unknown> {
  const a = lot.attrs;
  return a && typeof a === 'object' && !Array.isArray(a) ? (a as Record<string, unknown>) : {};
}

export function categoryOf(lot: Pick<Lot, 'category'>): AssetCategory {
  return isAssetCategory(lot.category) ? lot.category : 'APARTMENT';
}

/** The whole card for its seller and for administrators: category, place and every attribute (private ones too). */
export function cardOf(lot: LotCard) {
  return {
    category: categoryOf(lot),
    city: lot.city,
    addressPublic: lot.addressPublic,
    addressFull: lot.addressFull,
    attrs: attrsOf(lot),
  };
}

/**
 * The public card: private attributes and the ones the administrator hid are absent; city and public address are
 * `null` when hidden or empty (shares, securities and debts have no address).
 */
export function publicCardOf(lot: LotCard & Pick<Lot, 'visibleFields'>) {
  const shown = new Set(lot.visibleFields);
  const category = categoryOf(lot);
  return {
    category,
    city: shown.has('city') && lot.city ? lot.city : null,
    addressPublic: shown.has('addressPublic') && lot.addressPublic ? lot.addressPublic : null,
    attrs: publicAttrs(category, attrsOf(lot), lot.visibleFields),
  };
}

export function auctionOf(a: Auction | null) {
  if (!a) return null;
  return {
    id: a.id,
    status: a.status,
    startsAt: a.startsAt,
    firstBidDeadlineAt: a.firstBidDeadlineAt,
    endsAt: a.endsAt,
    startPriceTenge: a.startPriceTenge,
    currentPriceTenge: a.currentPriceTenge,
    bidsCount: a.bidsCount,
    cancelReason: a.cancelReason,
  };
}

export type FileRef = {
  id: string;
  kind: string;
  /** Type of a private document from `ASSET_DOCS[category]`; `null` for photos. */
  docType: string | null;
  name: string;
  mime: string;
  url: string;
  previewUrl: string | null;
};
export type FileUrlFn = (f: File, preview: boolean) => Promise<string>;

export async function fileRefs(files: File[], url: FileUrlFn): Promise<FileRef[]> {
  return Promise.all(
    files.map(async (f) => ({
      id: f.id,
      kind: f.kind,
      docType: f.docType,
      name: f.originalName,
      mime: f.mime,
      url: await url(f, false),
      previewUrl: f.previewKey ? await url(f, true) : null,
    })),
  );
}

export const isLang = (v: string): v is Lang => (LANGS as readonly string[]).includes(v);
