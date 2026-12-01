export interface PersonVerificationResult {
  status: 'VERIFIED' | 'REJECTED';
  fullName?: string;
  birthDate?: string; // YYYY-MM-DD
  isResident: boolean;
  providerRef: string;
  /** Simulator only: the provider delivers the same answer twice (AT15). */
  repeated?: boolean;
}

export interface CompanyVerificationResult {
  status: 'VERIFIED' | 'REJECTED';
  name?: string;
  active?: boolean;
  directorIin?: string;
  directorName?: string;
  founders: string[]; // ИИН of founders
  providerRef: string;
}

export interface RelationResult {
  companies: Array<{ bin: string; relation: 'DIRECTOR' | 'FOUNDER'; quality: 'EXACT' | 'PARTIAL' }>;
  partial: boolean;
}

/** Smart Bridge (ИИН/БИН) port. Implementations throw ProviderError on technical failures. */
export interface IdentityProvider {
  readonly name: string;
  verifyPerson(req: { iin: string; requestId: string; consentVersion: string; attempt: number }): Promise<PersonVerificationResult>;
  verifyCompany(req: { bin: string; requestId: string }): Promise<CompanyVerificationResult>;
  findRelations(req: { iin: string }): Promise<RelationResult>;
}

export const IDENTITY_PROVIDER = Symbol('IDENTITY_PROVIDER');
