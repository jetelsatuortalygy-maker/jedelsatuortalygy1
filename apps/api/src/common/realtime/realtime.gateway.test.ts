import { describe, expect, it } from 'vitest';
import type { Socket } from 'socket.io';
import { RealtimeGateway } from './realtime.gateway';
import { RoomAuthorizer } from './room-authorizer';

const ROOM = 'auction:00000000-0000-0000-0000-000000000001:participants';

function setup(userId: string | undefined, identifyMs: number) {
  const authorizer = new RoomAuthorizer();
  authorizer.setIdentify(() => new Promise((resolve) => setTimeout(() => resolve(userId), identifyMs)));
  authorizer.addRule(async (uid, room) => (room === ROOM ? uid === 'u1' : undefined));
  const joined: string[] = [];
  const client = { data: {} as Record<string, unknown>, join: async (r: string) => void joined.push(r), leave: async () => undefined } as unknown as Socket;
  return { gateway: new RealtimeGateway(authorizer), client, joined };
}

describe('RealtimeGateway', () => {
  it('a subscription sent right after connect waits for the session lookup (a bidder gets the participants room)', async () => {
    const { gateway, client, joined } = setup('u1', 30);
    const connected = gateway.handleConnection(client);
    // The client does not wait: `subscribe` comes while the session is still being looked up.
    const answer = await gateway.subscribe(client, { room: ROOM });
    await connected;
    expect(answer).toEqual({ ok: true });
    expect(joined).toEqual(['user:u1', ROOM]);
  });

  it('a guest is still refused the participants room, the public room is open', async () => {
    const { gateway, client } = setup(undefined, 5);
    void gateway.handleConnection(client);
    expect(await gateway.subscribe(client, { room: ROOM })).toEqual({ ok: false, code: 'ACCESS_DENIED' });
    expect(await gateway.subscribe(client, { room: 'auction:00000000-0000-0000-0000-000000000001:public' })).toEqual({ ok: true });
  });
});
