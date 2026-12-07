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

  handleConnection(client: Socket): Promise<void> {
    // A client subscribes right after `connect`, often before the session lookup is over: the subscriptions wait for
    // it (`whoIs`), or a bidder would be refused the participants' room and miss the leader's updates.
    const identified = this.identify(client);
    client.data.identified = identified;
    return identified.then(() => undefined);
  }

  private async identify(client: Socket): Promise<string | undefined> {
    try {
      const userId = await this.authorizer.identify(client);
      client.data.userId = userId;
      if (userId) await client.join(`user:${userId}`);
      return userId;
    } catch (e) {
      this.logger.warn(`socket identify failed: ${(e as Error).message}`);
      return undefined;
    }
  }

  private whoIs(client: Socket): Promise<string | undefined> {
    const p = client.data.identified as Promise<string | undefined> | undefined;
    return p ?? Promise.resolve(client.data.userId as string | undefined);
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
    const allowed = await this.authorizer.canJoin(await this.whoIs(client), room);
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
