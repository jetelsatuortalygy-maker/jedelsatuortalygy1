import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService, type Db } from '../db/prisma.service';
import { DEFAULT_SETTINGS, type PlatformSettings, type SettingsKey } from './defaults';

/** Typed access to `platform_settings` (values merged over defaults, cached briefly). */
@Injectable()
export class SettingsService {
  private cache = new Map<SettingsKey, { at: number; value: unknown; version: number }>();
  private readonly ttlMs = 5_000;

  constructor(private readonly prisma: PrismaService) {}

  async get<K extends SettingsKey>(key: K, db?: Db): Promise<PlatformSettings[K]> {
    return (await this.getWithVersion(key, db)).value;
  }

  async getWithVersion<K extends SettingsKey>(key: K, db?: Db): Promise<{ value: PlatformSettings[K]; version: number }> {
    const hit = this.cache.get(key);
    if (!db && hit && Date.now() - hit.at < this.ttlMs) return { value: hit.value as PlatformSettings[K], version: hit.version };
    const row = await (db ?? this.prisma).platformSetting.findUnique({ where: { key } });
    const def = DEFAULT_SETTINGS[key];
    const value = (row ? replaceWhole(key, mergeDeep(def, legacy(key, row.valueJson)), row.valueJson) : def) as PlatformSettings[K];
    const version = row?.version ?? 0;
    this.cache.set(key, { at: Date.now(), value, version });
    return { value, version };
  }

  async set<K extends SettingsKey>(db: Db, key: K, value: PlatformSettings[K], updatedBy: string | null): Promise<number> {
    const row = await db.platformSetting.upsert({
      where: { key },
      create: { key, valueJson: value as unknown as Prisma.InputJsonValue, updatedBy },
      update: { valueJson: value as unknown as Prisma.InputJsonValue, updatedBy, version: { increment: 1 } },
    });
    this.cache.delete(key);
    return row.version;
  }

  invalidate(): void {
    this.cache.clear();
  }
}

function mergeDeep(base: unknown, over: unknown): unknown {
  if (Array.isArray(over)) return over;
  if (base && typeof base === 'object' && over && typeof over === 'object') {
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [k, v] of Object.entries(over as Record<string, unknown>)) out[k] = mergeDeep(out[k], v);
    return out;
  }
  return over ?? base;
}

/**
 * Maps whose keys the owner removes as well as adds: the stored map replaces the default one instead of being merged
 * into it (otherwise a category taken out of `listingFee.byCategory` would come back from the defaults).
 */
const WHOLE_MAPS: Partial<Record<SettingsKey, string[]>> = { listingFee: ['byCategory'], pricing: ['depositFixedByCategory'] };

function replaceWhole(key: SettingsKey, merged: unknown, stored: unknown): unknown {
  const fields = WHOLE_MAPS[key];
  if (!fields || !merged || typeof merged !== 'object' || !stored || typeof stored !== 'object') return merged;
  const out = { ...(merged as Record<string, unknown>) };
  for (const f of fields) {
    const v = (stored as Record<string, unknown>)[f];
    if (v && typeof v === 'object' && !Array.isArray(v)) out[f] = v;
  }
  return out;
}

/**
 * Values saved by older versions: the MVP stored one apartment checklist as `moderation.checklist`; it is read as
 * `moderation.checklists.APARTMENT` unless that is already set (migration `assets_categories` converts stored rows).
 */
function legacy(key: SettingsKey, stored: unknown): unknown {
  if (key !== 'moderation' || !stored || typeof stored !== 'object' || Array.isArray(stored)) return stored;
  const { checklist, ...rest } = stored as Record<string, unknown>;
  if (!Array.isArray(checklist)) return stored;
  const checklists = (rest.checklists && typeof rest.checklists === 'object' ? rest.checklists : {}) as Record<string, unknown>;
  return { ...rest, checklists: { APARTMENT: checklist, ...checklists } };
}
