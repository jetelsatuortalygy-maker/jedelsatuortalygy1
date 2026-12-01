export interface SmsProvider {
  readonly name: string;
  send(req: { phone: string; text: string; dedupeKey: string }): Promise<{ providerMessageId: string }>;
}
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');
