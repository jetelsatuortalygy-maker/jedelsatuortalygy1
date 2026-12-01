import { CircuitBreaker, fetchJson } from '../http';
import type { CompanyVerificationResult, IdentityProvider, PersonVerificationResult, RelationResult } from './identity.port';

/**
 * Smart Bridge adapter (production). Smart Bridge (the government data exchange gateway) does not publish
 * a public API reference; the endpoint paths and fields below are placeholders.
 * TODO(real): after the ТОО signs the Smart Bridge contract, map the actual service codes
 * (ГБД ФЛ for persons, ГБД ЮЛ for companies) and response fields. Only the mapping changes — not the callers.
 */
export class SmartBridgeIdentityProvider implements IdentityProvider {
  readonly name = 'smartbridge';
  private readonly breaker = new CircuitBreaker('smartbridge');

  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {
    if (!baseUrl || !token) throw new Error('SMARTBRIDGE_BASE_URL and SMARTBRIDGE_TOKEN are required');
  }

  private call<T>(path: string, body: unknown): Promise<T> {
    return this.breaker.run(() =>
      fetchJson<T>(this.name, `${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
        body: JSON.stringify(body),
        timeoutMs: 15_000,
      }),
    );
  }

  async verifyPerson(req: { iin: string; requestId: string; consentVersion: string }): Promise<PersonVerificationResult> {
    const r = await this.call<{ found: boolean; fullName?: string; birthDate?: string; resident?: boolean; requestId: string }>(
      '/gbdfl/person',
      { iin: req.iin, requestId: req.requestId, consentVersion: req.consentVersion },
    );
    return r.found
      ? { status: 'VERIFIED', fullName: r.fullName, birthDate: r.birthDate, isResident: r.resident ?? true, providerRef: r.requestId }
      : { status: 'REJECTED', isResident: true, providerRef: r.requestId };
  }

  async verifyCompany(req: { bin: string; requestId: string }): Promise<CompanyVerificationResult> {
    const r = await this.call<{ found: boolean; name?: string; active?: boolean; directorIin?: string; directorName?: string; founders?: string[]; requestId: string }>(
      '/gbdul/company',
      { bin: req.bin, requestId: req.requestId },
    );
    return r.found
      ? { status: 'VERIFIED', name: r.name, active: r.active, directorIin: r.directorIin, directorName: r.directorName, founders: r.founders ?? [], providerRef: r.requestId }
      : { status: 'REJECTED', founders: [], providerRef: r.requestId };
  }

  async findRelations(req: { iin: string }): Promise<RelationResult> {
    const r = await this.call<{ companies: RelationResult['companies']; partial?: boolean }>('/gbdul/relations', { iin: req.iin });
    return { companies: r.companies ?? [], partial: r.partial ?? true };
  }
}
