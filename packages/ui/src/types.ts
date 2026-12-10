/** Shapes returned by the API (dates arrive as ISO strings). */
export interface MeView {
  id: string;
  fullName: string;
  maskedIin: string | null;
  isResident: boolean;
  maskedPhone: string | null;
  lang: string;
  roles: string[];
  status: string;
  frozenReason: string | null;
  actingSubject: string;
  demoAccount: boolean;
  /** Stage 14 («до ТОО»): NONE (phone only) → PENDING → VERIFIED | REJECTED. */
  kycStatus?: 'NONE' | 'PENDING' | 'VERIFIED' | 'REJECTED';
  organizations: Array<{
    id: string;
    name: string;
    maskedBin: string;
    role: string;
    status: string;
    validUntil: string | null;
    decisionReason: string | null;
    /** Stage 12: BANK — accredited by an administrator; `bankRequested` — added as a bank, waits for it. */
    kind?: 'COMPANY' | 'BANK';
    bankRequested?: boolean;
    /** Stage 14: a company added without Smart Bridge waits for the administrator (PENDING). */
    verificationStatus?: string;
  }>;
}

const DEVICE_KEY = 'jso.device';

/** Random per-browser id used to recognise known devices (not a tracking fingerprint). */
export function deviceId(): string {
  try {
    let v = localStorage.getItem(DEVICE_KEY);
    if (!v) {
      v = `d-${crypto.randomUUID()}`;
      localStorage.setItem(DEVICE_KEY, v);
    }
    return v;
  } catch {
    return 'd-no-storage-device';
  }
}
