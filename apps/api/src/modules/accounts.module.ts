import { Module, OnModuleInit } from '@nestjs/common';
import type { Socket } from 'socket.io';
import { RoomAuthorizer } from '../common/realtime/room-authorizer';
import { PrismaService } from '../common/db/prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { COOKIES } from '../common/auth/cookies';
import { AuthService } from './auth/auth.service';
import { OtpService } from './auth/otp.service';
import { AuthController } from './auth/auth.controller';
import { IdentityService } from './identity/identity.service';
import { KycService } from './identity/kyc.service';
import { AdminKycController, KycController } from './identity/kyc.controller';
import { MeService } from './me/me.service';
import { MeController } from './me/me.controller';
import { OrganizationsService } from './organizations/organizations.service';
import { OrganizationsController } from './organizations/organizations.controller';
import { AdminAuthService } from './admin/admin-auth.service';
import { AdminAuthController } from './admin/admin-auth.controller';
import { AdminUsersController } from './admin/admin-users.controller';
import { AdminSettingsController } from './admin/admin-settings.controller';
import { DemoController } from './demo/demo.controller';
import { LegalModule } from './legal/legal.module';

function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/** Identity, authentication, profiles, organizations, admin sign-in and user administration. */
@Module({
  imports: [LegalModule],
  providers: [
    AuthService,
    OtpService,
    IdentityService,
    KycService,
    MeService,
    OrganizationsService,
    AdminAuthService,
  ],
  controllers: [
    AuthController,
    MeController,
    KycController,
    OrganizationsController,
    AdminAuthController,
    AdminUsersController,
    AdminKycController,
    AdminSettingsController,
    DemoController,
  ],
  exports: [OtpService, MeService, IdentityService, KycService, OrganizationsService],
})
export class AccountsModule implements OnModuleInit {
  constructor(
    private readonly rooms: RoomAuthorizer,
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  onModuleInit(): void {
    // Sockets are identified by the same session cookie; banned/revoked sessions get no user room.
    this.rooms.setIdentify(async (client: Socket) => {
      const token = cookieValue(client.handshake.headers.cookie, COOKIES.USER.sid);
      if (!token) return undefined;
      const s = await this.prisma.session.findUnique({ where: { tokenHash: this.crypto.sha256(token) }, include: { user: true } });
      if (!s || s.revokedAt || s.expiresAt <= new Date() || s.sessionVersion !== s.user.sessionVersion || s.user.status === 'BANNED') return undefined;
      return s.userId;
    });
  }
}
