import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { Db } from '../db/prisma.service';

export interface AuditInput {
  actorUserId?: string | null;
  actingSubject?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  reason?: string | null;
  ip?: string | null;
  data?: Prisma.InputJsonValue;
}

/** Append-only audit log. Always written inside the same transaction as the change it describes. */
@Injectable()
export class AuditService {
  async record(db: Db, e: AuditInput): Promise<void> {
    await db.auditEvent.create({
      data: {
        actorUserId: e.actorUserId ?? null,
        actingSubject: e.actingSubject ?? null,
        action: e.action,
        targetType: e.targetType,
        targetId: e.targetId,
        reason: e.reason ?? null,
        ip: e.ip ?? null,
        dataJson: e.data,
      },
    });
  }
}
