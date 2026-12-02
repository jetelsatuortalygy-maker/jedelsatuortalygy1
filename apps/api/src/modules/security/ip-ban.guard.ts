import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { clientIp, type AppRequest } from '../../common/http/request-context';
import { SanctionsService } from '../sanctions/sanctions.service';

/**
 * An address from the ban registry gets no access to the user API at all: login, registration, admission, bids,
 * lots and payouts alike (docs/01 §6). The admin panel is left out so that a mistaken ban of an office address
 * can be lifted, and the public reference data stays open so the refusal screen can show the contacts.
 */
@Injectable()
export class IpBanGuard implements CanActivate {
  constructor(private readonly sanctions: SanctionsService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const path = req.path;
    if (!path.startsWith('/api/v1/') || path.startsWith('/api/v1/admin/') || path.startsWith('/api/v1/meta') || path === '/api/v1/operator' || path.startsWith('/api/v1/webhooks/')) return true;
    await this.sanctions.assertIpNotBanned(clientIp(req));
    return true;
  }
}
