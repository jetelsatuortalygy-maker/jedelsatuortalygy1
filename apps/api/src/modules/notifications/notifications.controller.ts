import { Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Auth, CurrentAuth } from '../../common/auth/auth.decorators';
import type { AuthContext } from '../../common/http/request-context';
import { PrismaService } from '../../common/db/prisma.service';

@ApiTags('notifications')
@Controller('api/v1/me/notifications')
@Auth()
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@CurrentAuth() auth: AuthContext, @Query() q: unknown) {
    const { limit, unreadOnly } = z
      .object({ limit: z.coerce.number().int().min(1).max(100).default(50), unreadOnly: z.enum(['true', 'false']).optional() })
      .parse(q);
    const where = { userId: auth.userId, ...(unreadOnly === 'true' ? { readAt: null } : {}) };
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit }),
      this.prisma.notification.count({ where: { userId: auth.userId, readAt: null } }),
    ]);
    return {
      unread,
      items: items.map((n) => ({ id: n.id, type: n.type, vars: n.payloadJson, lotId: n.lotId, dealId: n.dealId, readAt: n.readAt, createdAt: n.createdAt })),
    };
  }

  @Post(':id/read')
  async read(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.notification.updateMany({ where: { id, userId: auth.userId, readAt: null }, data: { readAt: new Date() } });
    return { ok: true };
  }

  @Post('read-all')
  async readAll(@CurrentAuth() auth: AuthContext) {
    await this.prisma.notification.updateMany({ where: { userId: auth.userId, readAt: null }, data: { readAt: new Date() } });
    return { ok: true };
  }
}
