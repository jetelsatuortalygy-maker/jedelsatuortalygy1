import { CircuitBreaker, fetchJson, ProviderError } from '../http';
import type { SmsProvider } from './sms.port';

/**
 * Mobizon (mobizon.kz) adapter: GET/POST {base}/service/message/sendsmsmessage?output=json&api=v1&apiKey=…
 * with recipient (digits only), text and optional sender name (alpha name registered in Mobizon).
 * Response: { code: 0, data: { messageId }, message } — code 0 means accepted.
 */
export class MobizonSmsProvider implements SmsProvider {
  readonly name = 'mobizon';
  private readonly breaker = new CircuitBreaker('mobizon');

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly sender?: string,
  ) {
    if (!apiKey) throw new Error('MOBIZON_API_KEY is required');
  }

  async send(req: { phone: string; text: string; dedupeKey: string }): Promise<{ providerMessageId: string }> {
    const params = new URLSearchParams({ output: 'json', api: 'v1', apiKey: this.apiKey });
    const form = new URLSearchParams({ recipient: req.phone.replace(/\D/g, ''), text: req.text });
    if (this.sender) form.set('from', this.sender);
    const r = await this.breaker.run(() =>
      fetchJson<{ code: number; data?: { messageId?: string }; message?: string }>(
        this.name,
        `${this.baseUrl}/service/message/sendsmsmessage?${params.toString()}`,
        { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString(), timeoutMs: 10_000, retries: 1 },
      ),
    );
    if (r.code !== 0 || !r.data?.messageId) throw new ProviderError('PROVIDER_UNAVAILABLE', this.name, r.message ?? `code ${r.code}`);
    return { providerMessageId: r.data.messageId };
  }
}
