import { ASSET_DOCS, type AssetCategory, type AssetDoc } from './assets';
import type { LotStatus } from './lot';
import type { ChecklistItem } from '../schemas/lots';

/**
 * Banks (docs/08 §4, D17, A24, A25). A bank is an organization with a mark set by an administrator after checking
 * its licence — not a new kind of user: its employees are ordinary verified persons acting for it (the ТОО flow).
 */
export const ORGANIZATION_KINDS = ['COMPANY', 'BANK'] as const;
export type OrganizationKind = (typeof ORGANIZATION_KINDS)[number];

/**
 * Basis of a sale (`lots.sale_basis`): OWNER — an ordinary sale by the owner; PLEDGE — pledged property sold by the
 * bank (the pledgee); BANK_OWNED — property on the bank's balance. PLEDGE and BANK_OWNED are for banks only.
 */
export const SALE_BASES = ['OWNER', 'PLEDGE', 'BANK_OWNED'] as const;
export type SaleBasis = (typeof SALE_BASES)[number];

export const isSaleBasis = (v: unknown): v is SaleBasis => typeof v === 'string' && (SALE_BASES as readonly string[]).includes(v);

/** A sale basis that only a bank may choose. */
export const isBankSaleBasis = (b: SaleBasis): boolean => b !== 'OWNER';

/** May a seller acting for an organization of this kind (or as a person: `null`) list on this basis? */
export function saleBasisAllowed(basis: SaleBasis, sellerOrgKind: OrganizationKind | null): boolean {
  return basis === 'OWNER' || sellerOrgKind === 'BANK';
}

const doc = (type: string, required = false): AssetDoc => ({ type, required });

/** Documents the basis adds to the category's list (docs/08 §4); ★ = `required`. */
export const SALE_BASIS_DOCS: Record<SaleBasis, readonly AssetDoc[]> = {
  OWNER: [],
  PLEDGE: [doc('pledge_agreement', true), doc('enforcement_basis', true), doc('default_notice', true), doc('valuation_report')],
  BANK_OWNED: [doc('balance_cert', true)],
};

/**
 * Category documents that cannot exist for pledged property: a certificate that there is NO pledge. On PLEDGE the
 * pledge agreement takes its place, so it becomes optional (S150). Every other ★ document of the category stays.
 */
export const PLEDGE_OPTIONAL_DOCS: readonly string[] = ['no_pledge_cert'];

/**
 * Every document type of a lot: the category's list with the basis's documents before «Другое». The category's ★
 * documents stay required on every basis (the title document of pledged property too), except a «no pledge»
 * certificate on PLEDGE.
 */
export function lotDocs(category: AssetCategory, saleBasis: SaleBasis = 'OWNER'): AssetDoc[] {
  const own = ASSET_DOCS[category].map((d) => (saleBasis === 'PLEDGE' && PLEDGE_OPTIONAL_DOCS.includes(d.type) ? { ...d, required: false } : d));
  const extra = SALE_BASIS_DOCS[saleBasis].filter((d) => !own.some((o) => o.type === d.type));
  const other = own.filter((d) => d.type === 'other');
  return [...own.filter((d) => d.type !== 'other'), ...extra, ...other];
}

/** The ★ documents of a lot: the category's plus the basis's (`ASSET_DOCS[category] + SALE_BASIS_DOCS[saleBasis]`). */
export function requiredDocs(category: AssetCategory, saleBasis: SaleBasis = 'OWNER'): AssetDoc[] {
  return lotDocs(category, saleBasis).filter((d) => d.required);
}

/** Types of the ★ documents, in the order of `lotDocs` (for `missingDocTypes`). */
export const requiredDocTypesOf = (category: AssetCategory, saleBasis: SaleBasis = 'OWNER'): string[] =>
  requiredDocs(category, saleBasis).map((d) => d.type);

/** Is `docType` one of the lot's document types? */
export const lotDocAllowed = (category: AssetCategory, saleBasis: SaleBasis, docType: string): boolean =>
  lotDocs(category, saleBasis).some((d) => d.type === docType);

/**
 * Extra items of the moderation checklist by basis (docs/08 §4), in four languages. They are added to the category's
 * checklist (`moderation.checklists[category]`); ids start with `basis_` and never collide with the category's.
 */
export const SALE_BASIS_CHECKLIST: Record<SaleBasis, readonly ChecklistItem[]> = {
  OWNER: [],
  PLEDGE: [
    {
      id: 'basis_bank_right',
      ru: 'Право банка на реализацию подтверждено (решение суда, исполнительная надпись или соглашение о внесудебной реализации)',
      kk: 'Банктің өткізу құқығы расталды (сот шешімі, атқарушылық жазба немесе соттан тыс өткізу туралы келісім)',
      en: 'The bank’s right to sell is confirmed (court decision, writ of execution or out-of-court sale agreement)',
      zh: '银行的变卖权已确认（法院判决、执行公证书或庭外变卖协议）',
    },
    {
      id: 'basis_pledgor_notified',
      ru: 'Залогодатель уведомлён, сроки соблюдены',
      kk: 'Кепіл берушіге хабарланды, мерзімдер сақталды',
      en: 'The pledgor has been notified and the time limits are met',
      zh: '已通知出质人，期限符合规定',
    },
  ],
  BANK_OWNED: [
    {
      id: 'basis_bank_balance',
      ru: 'Имущество на балансе банка подтверждено, право банка распоряжаться им не ограничено',
      kk: 'Мүліктің банк балансында екені расталды, банктің оған билік ету құқығы шектелмеген',
      en: 'The property is confirmed to be on the bank’s balance sheet, and the bank’s right to dispose of it is not restricted',
      zh: '已确认该财产在银行资产负债表上，银行的处分权不受限制',
    },
  ],
};

/** The whole moderation checklist of a lot: the category's items, then the basis's. */
export function lotChecklist(categoryItems: readonly ChecklistItem[], saleBasis: SaleBasis): ChecklistItem[] {
  return [...categoryItems, ...SALE_BASIS_CHECKLIST[saleBasis]];
}

/** Every item ticked (publication is refused with CHECKLIST_INCOMPLETE otherwise). */
export function checklistComplete(items: readonly Pick<ChecklistItem, 'id'>[], checked: Record<string, boolean>): boolean {
  return items.every((i) => checked[i.id] === true);
}

/**
 * Lots that hold an organization's bank status: a lot on a bank basis that is not finished (a draft too — it could
 * still be sent). Revoking the status is refused while there is one (BANK_HAS_ACTIVE_LOTS).
 */
export const BANK_LOT_OPEN: readonly LotStatus[] = ['DRAFT', 'SUBMITTED', 'NEEDS_CHANGES', 'APPROVED', 'PUBLISHED'];

/** Lots whose base price counts in «сумма базовых цен» of the portfolio: in moderation or on sale. */
export const PORTFOLIO_BASE_STATUSES: readonly LotStatus[] = ['SUBMITTED', 'NEEDS_CHANGES', 'APPROVED', 'PUBLISHED'];

/** Summary of an organization's lots for «Мои лоты» (`GET /api/v1/me/seller/portfolio`). */
export interface SellerPortfolio {
  /** Every lot status, zeros included. */
  byStatus: Record<LotStatus, number>;
  /** Sum of the base prices (approved, else proposed) of the lots in `PORTFOLIO_BASE_STATUSES`. */
  baseTotalTenge: bigint;
  /** Sum of the prices of completed deals. */
  soldTotalTenge: bigint;
  /** Number of completed deals («Продано»). */
  soldCount: number;
  /** Deals that are not closed yet. */
  dealsOpen: number;
}
