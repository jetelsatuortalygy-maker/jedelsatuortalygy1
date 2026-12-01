import { Injectable } from '@nestjs/common';
import type { Socket } from 'socket.io';

/**
 * Decides who may join which room. Extended by later stages (auth, admissions).
 * Default policy: public auction rooms are open; everything else is denied.
 */
@Injectable()
export class RoomAuthorizer {
  private identifyFn: (client: Socket) => Promise<string | undefined> = async () => undefined;
  private rules: Array<(userId: string | undefined, room: string) => Promise<boolean | undefined>> = [];

  setIdentify(fn: (client: Socket) => Promise<string | undefined>): void {
    this.identifyFn = fn;
  }

  addRule(rule: (userId: string | undefined, room: string) => Promise<boolean | undefined>): void {
    this.rules.push(rule);
  }

  identify(client: Socket): Promise<string | undefined> {
    return this.identifyFn(client);
  }

  async canJoin(userId: string | undefined, room: string): Promise<boolean> {
    if (/^auction:[0-9a-f-]{36}:public$/.test(room)) return true;
    for (const rule of this.rules) {
      const r = await rule(userId, room);
      if (r !== undefined) return r;
    }
    return false;
  }
}
