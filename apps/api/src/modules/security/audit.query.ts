import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/db/prisma.service';

export interface AuditFilter {
  action?: string;
  targetType?: string;
  targetId?: string;
  actorUserId?: string;
  from?: string;
  to?: string;
  page: number;
}

const PAGE = 100;
const EXPORT_LIMIT = 20_000;

/** A spreadsheet must never run a cell as a formula, whatever a user managed to put into a reason. */
function cell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** The audit journal for the admins: filters, pages and a CSV export (docs/06 §8). The journal itself is append-only. */
@Injectable()
export class AuditQuery {
  constructor(private readonly prisma: PrismaService) {}

  private where(f: AuditFilter): Prisma.AuditEventWhereInput {
    return {
      ...(f.action ? { action: { contains: f.action.toUpperCase() } } : {}),
      ...(f.targetType ? { targetType: f.targetType } : {}),
      ...(f.targetId ? { targetId: f.targetId } : {}),
      ...(f.actorUserId ? { actorUserId: f.actorUserId } : {}),
      ...(f.from || f.to ? { at: { ...(f.from ? { gte: new Date(f.from) } : {}), ...(f.to ? { lte: new Date(f.to) } : {}) } } : {}),
    };
  }

  private async withNames<T extends { actorUserId: string | null }>(rows: T[]) {
    const ids = [...new Set(rows.flatMap((r) => (r.actorUserId ? [r.actorUserId] : [])))];
    const people = await this.prisma.personProfile.findMany({ where: { userId: { in: ids } }, select: { userId: true, fullName: true } });
    const name = new Map(people.map((p) => [p.userId, p.fullName]));
    return rows.map((r) => ({ ...r, actorName: r.actorUserId ? (name.get(r.actorUserId) ?? '') : '' }));
  }

  async list(f: AuditFilter) {
    const where = this.where(f);
    const [total, rows] = await Promise.all([
      this.prisma.auditEvent.count({ where }),
      this.prisma.auditEvent.findMany({ where, orderBy: [{ at: 'desc' }, { id: 'desc' }], skip: (f.page - 1) * PAGE, take: PAGE }),
    ]);
    const items = (await this.withNames(rows)).map((r) => ({
      id: r.id,
      at: r.at,
      actorUserId: r.actorUserId,
      actorName: r.actorName,
      actingSubject: r.actingSubject,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      reason: r.reason,
      ip: r.ip,
      data: r.dataJson,
    }));
    return { total, pageSize: PAGE, items };
  }

  async csv(f: AuditFilter): Promise<string> {
    const rows = await this.withNames(await this.prisma.auditEvent.findMany({ where: this.where(f), orderBy: [{ at: 'desc' }, { id: 'desc' }], take: EXPORT_LIMIT }));
    const head = ['at', 'actor', 'actor_id', 'acting_subject', 'action', 'target_type', 'target_id', 'reason', 'ip', 'data'];
    const lines = rows.map((r) =>
      [r.at.toISOString(), r.actorName, r.actorUserId, r.actingSubject, r.action, r.targetType, r.targetId, r.reason, r.ip, r.dataJson ? JSON.stringify(r.dataJson) : ''].map(cell).join(','),
    );
    // BOM: Excel opens UTF-8 with Cyrillic correctly.
    return `\uFEFF${head.join(',')}\r\n${lines.join('\r\n')}\r\n`;
  }
}
