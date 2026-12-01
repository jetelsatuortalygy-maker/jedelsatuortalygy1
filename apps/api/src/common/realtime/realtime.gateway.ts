import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { RoomAuthorizer } from './room-authorizer';

/**
 * Socket.IO gateway. Clients `subscribe` to rooms; the server authorizes each room.
 * `time` returns server time for clock-skew estimation (timer is computed from server time).
 */
@WebSocketGateway({ path: '/socket.io' })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger('Realtime');
  @WebSocketServer() server!: Server;

  constructor(private readonly authorizer: RoomAuthorizer) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const userId = await this.authorizer.identify(client);
      client.data.userId = userId;
      if (userId) await client.join(`user:${userId}`);
    } catch (e) {
      this.logger.warn(`socket identify failed: ${(e as Error).message}`);
    }
  }

  /** How many sockets are in a room right now (across all API replicas). */
  async roomSize(room: string): Promise<number> {
    try {
      return (await this.server.in(room).fetchSockets()).length;
    } catch {
      return 0;
    }
  }

  @SubscribeMessage('time')
  time(): { serverTime: string } {
    return { serverTime: new Date().toISOString() };
  }

  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() client: Socket, @MessageBody() body: { room?: string }): Promise<{ ok: boolean; code?: string }> {
    const room = typeof body?.room === 'string' ? body.room : '';
    const allowed = await this.authorizer.canJoin(client.data.userId as string | undefined, room);
    if (!allowed) return { ok: false, code: 'ACCESS_DENIED' };
    await client.join(room);
    return { ok: true };
  }

  @SubscribeMessage('unsubscribe')
  async unsubscribe(@ConnectedSocket() client: Socket, @MessageBody() body: { room?: string }): Promise<{ ok: boolean }> {
    if (typeof body?.room === 'string') await client.leave(body.room);
    return { ok: true };
  }
}
