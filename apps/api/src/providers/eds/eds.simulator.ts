import { randomBytes } from 'node:crypto';
import { DomainError } from '../../common/errors/domain-error';
import type { EdsProvider, EdsVerification } from './eds.port';

/** Demo certificates offered by the "Войти с ЭЦП" dialog in demo mode. */
export const DEMO_CERTS: Record<string, { fullName: string; isResident: boolean; subjectId: string }> = {
  'DEMO-NONRES-001': { fullName: 'John Demo Smith', isResident: false, subjectId: 'DEMO-NONRES-001' },
  'DEMO-NONRES-002': { fullName: 'Li Demo Wei', isResident: false, subjectId: 'DEMO-NONRES-002' },
  'DEMO-RES-930909300005': { fullName: 'Айгерим Покупатель-1', isResident: true, subjectId: '930909300005' },
};

/**
 * ЭЦП simulator. The "signature" is base64(JSON {cert, nonce}) produced by the demo dialog.
 * The server still checks that the nonce was issued by us and not used before.
 */
export class EdsSimulator implements EdsProvider {
  readonly name = 'simulator';

  async createChallenge(): Promise<{ nonce: string }> {
    return { nonce: randomBytes(24).toString('base64url') };
  }

  async verifySignature(req: { nonce: string; cms: string }): Promise<EdsVerification> {
    let parsed: { cert?: string; nonce?: string };
    try {
      parsed = JSON.parse(Buffer.from(req.cms, 'base64').toString('utf8')) as { cert?: string; nonce?: string };
    } catch {
      throw new DomainError('EDS_INVALID', 400);
    }
    const cert = parsed.cert ? DEMO_CERTS[parsed.cert] : undefined;
    if (!cert || parsed.nonce !== req.nonce) throw new DomainError('EDS_INVALID', 400);
    return {
      subjectId: cert.subjectId,
      fullName: cert.fullName,
      certSerial: parsed.cert!,
      isResident: cert.isResident,
      validTo: new Date(Date.now() + 90 * 24 * 3600_000),
    };
  }
}
