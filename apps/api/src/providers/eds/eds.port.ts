export interface EdsVerification {
  subjectId: string; // certificate subject id: ИИН for residents, certificate serial for non-residents
  fullName: string;
  certSerial: string;
  isResident: boolean;
  validTo: Date;
}

/** ЭЦП (NCALayer / НУЦ РК) port. */
export interface EdsProvider {
  readonly name: string;
  createChallenge(): Promise<{ nonce: string }>;
  verifySignature(req: { nonce: string; cms: string }): Promise<EdsVerification>;
}
export const EDS_PROVIDER = Symbol('EDS_PROVIDER');
