import {
  ASSET_CATEGORIES,
  DEFAULT_AUCTION_SETTINGS,
  DEFAULT_DEADLINES,
  DEFAULT_LISTING_FEE,
  DEFAULT_PRICING,
  DEFAULT_MANUAL_PAYMENTS,
  type AssetCategory,
  type ManualPaymentsSettings,
  type AuctionSettings,
  type ChecklistItem,
  type DeadlineParams,
  type ListingFeeSettings,
  type PricingParams,
} from '@jso/shared';
import { assetChecklistDefaults } from '@jso/i18n';

/** Default platform settings (docs/01). Stored in `platform_settings` with a version; admins edit them. */
export interface PlatformSettings {
  pricing: PricingParams;
  deadlines: DeadlineParams;
  otp: { ttlSeconds: number; maxAttempts: number; lockMinutes: number; resendSeconds: number; length: number };
  security: {
    withdrawCooldownHours: number;
    newDeviceWithdrawCooldownHours: number;
    confirmSellerAgreeBySms: boolean;
    adminSessionHours: number;
  };
  /** Checklists by asset category (docs/08 §1.4); the MVP key `checklist` is read as `checklists.APARTMENT`. */
  moderation: { slaHours: number; checklists: Record<AssetCategory, ChecklistItem[]> };
  /** The seller's entry fee (docs/08 §2). */
  listingFee: ListingFeeSettings;
  /** The descent and the quorum (docs/08 §3); fixed in the auction row at publication. */
  auction: AuctionSettings;
  /** Stage 14 (docs/09 §1): sign-in by phone. Foreign numbers (non-residents) are off by default (assumption A41). */
  auth: { allowForeignPhones: boolean };
  /** Stage 15 (docs/09 §2.3): payment by requisites — review time, work window, receipt and payout terms. */
  manualPayments: ManualPaymentsSettings;
}

export const DEFAULT_SETTINGS: PlatformSettings = {
  pricing: DEFAULT_PRICING,
  deadlines: DEFAULT_DEADLINES,
  otp: { ttlSeconds: 300, maxAttempts: 5, lockMinutes: 15, resendSeconds: 60, length: 6 },
  security: { withdrawCooldownHours: 24, newDeviceWithdrawCooldownHours: 24, confirmSellerAgreeBySms: false, adminSessionHours: 8 },
  moderation: {
    slaHours: 8,
    checklists: Object.fromEntries(ASSET_CATEGORIES.map((c) => [c, assetChecklistDefaults(c)])) as Record<AssetCategory, ChecklistItem[]>,
  },
  listingFee: DEFAULT_LISTING_FEE,
  auction: DEFAULT_AUCTION_SETTINGS,
  auth: { allowForeignPhones: false },
  manualPayments: DEFAULT_MANUAL_PAYMENTS,
};

export type SettingsKey = keyof PlatformSettings;
export const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingsKey[];
