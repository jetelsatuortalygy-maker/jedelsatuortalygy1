import type { Asset, Auction, File, Lot, LotTranslation } from '@prisma/client';
import { LANGS, type Lang } from '@jso/shared';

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

export function cardOf(asset: Asset) {
  return {
    cadastralNumber: asset.cadastralNumber,
    city: asset.city,
    addressFull: asset.addressFull,
    addressPublic: asset.addressPublic,
    areaM2: asset.areaM2.toString(),
    rooms: asset.rooms,
    floor: asset.floor,
    floorsTotal: asset.floorsTotal,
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
      name: f.originalName,
      mime: f.mime,
      url: await url(f, false),
      previewUrl: f.previewKey ? await url(f, true) : null,
    })),
  );
}

export const isLang = (v: string): v is Lang => (LANGS as readonly string[]).includes(v);
