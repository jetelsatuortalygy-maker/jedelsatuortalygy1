import { randomBytes } from 'node:crypto';
import { ProviderError } from '../http';
import type { EdsProvider, EdsVerification } from './eds.port';

/**
 * Real ЭЦП flow: the browser signs the nonce with NCALayer (wss://127.0.0.1:13579, method
 * `createCAdESFromBase64`), the server verifies the CMS against НУЦ РК (OCSP/CRL) and extracts subject
 * (ИИН in SERIALNUMBER for residents, certificate serial for temporary non-resident certificates).
 * TODO(real): plug a CMS verification service (e.g. NCANode or the НУЦ РК SDK) — needs the operator's
 * environment and certificates; the interface stays the same.
 */
export class NcaLayerEdsProvider implements EdsProvider {
  readonly name = 'ncalayer';

  async createChallenge(): Promise<{ nonce: string }> {
    return { nonce: randomBytes(24).toString('base64url') };
  }

  async verifySignature(): Promise<EdsVerification> {
    throw new ProviderError('PROVIDER_UNAVAILABLE', this.name, 'CMS verification service is not configured yet');
  }
}
