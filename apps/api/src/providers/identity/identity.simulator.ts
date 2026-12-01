import { iinBirthDate } from '@jso/shared';
import { ProviderError, sleep } from '../http';
import type { CompanyVerificationResult, IdentityProvider, PersonVerificationResult, RelationResult } from './identity.port';
import { SIM_COMPANIES, SIM_IIN, simulatedName } from './simulator.fixtures';

/** Smart Bridge simulator (docs/05): any valid ИИН → VERIFIED after a delay; special ИИН reproduce failures. */
export class IdentitySimulator implements IdentityProvider {
  readonly name = 'simulator';
  constructor(private readonly delayMs: number) {}

  async verifyPerson(req: { iin: string; requestId: string; attempt: number }): Promise<PersonVerificationResult> {
    await sleep(this.delayMs);
    const ref = `sim-${req.requestId}`;
    if (req.iin === SIM_IIN.UNAVAILABLE) throw new ProviderError('PROVIDER_UNAVAILABLE', this.name, 'HTTP 503');
    if (req.iin === SIM_IIN.TIMEOUT_FIRST && req.attempt <= 1) throw new ProviderError('PROVIDER_TIMEOUT', this.name);
    if (req.iin === SIM_IIN.REJECTED) return { status: 'REJECTED', isResident: true, providerRef: ref };
    const bd = iinBirthDate(req.iin);
    return {
      status: 'VERIFIED',
      fullName: simulatedName(req.iin),
      birthDate: bd ? bd.toISOString().slice(0, 10) : undefined,
      isResident: true,
      providerRef: ref,
      repeated: req.iin === SIM_IIN.REPEATED_RESPONSE,
    };
  }

  async verifyCompany(req: { bin: string; requestId: string }): Promise<CompanyVerificationResult> {
    await sleep(Math.min(this.delayMs, 500));
    const c = SIM_COMPANIES[req.bin];
    const ref = `sim-${req.requestId}`;
    if (!c) {
      // Any other valid БИН: an active company whose director is unknown to us.
      return { status: 'VERIFIED', name: `ТОО «Компания ${req.bin.slice(-4)}»`, active: true, directorIin: '900101300007', directorName: simulatedName('900101300007'), founders: [], providerRef: ref };
    }
    return { status: 'VERIFIED', name: c.name, active: true, directorIin: c.directorIin, directorName: simulatedName(c.directorIin), founders: c.founders, providerRef: ref };
  }

  async findRelations(req: { iin: string }): Promise<RelationResult> {
    const companies: RelationResult['companies'] = [];
    for (const [bin, c] of Object.entries(SIM_COMPANIES)) {
      if (c.directorIin === req.iin) companies.push({ bin, relation: 'DIRECTOR', quality: 'EXACT' });
      else if (c.founders.includes(req.iin)) companies.push({ bin, relation: 'FOUNDER', quality: 'EXACT' });
    }
    return { companies, partial: false };
  }
}
