import { Global, Module } from '@nestjs/common';
import { RealtimeService } from './realtime.service';
import { RealtimeGateway } from './realtime.gateway';
import { RoomAuthorizer } from './room-authorizer';

@Global()
@Module({ providers: [RealtimeService, RealtimeGateway, RoomAuthorizer], exports: [RealtimeService, RoomAuthorizer, RealtimeGateway] })
export class RealtimeModule {}
