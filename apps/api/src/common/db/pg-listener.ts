import { Client } from 'pg';

/** Small wrapper around a dedicated pg connection for LISTEN/NOTIFY. */
export class PgListener {
  private client?: Client;

  constructor(private readonly url: string) {}

  async listen(channel: string, onNotify: () => void): Promise<void> {
    if (!/^[a-z_]+$/.test(channel)) throw new Error('invalid channel');
    this.client = new Client({ connectionString: this.url.replace(/\?schema=[^&]+/, '') });
    this.client.on('notification', onNotify);
    this.client.on('error', () => undefined);
    await this.client.connect();
    await this.client.query(`LISTEN ${channel}`);
  }

  async close(): Promise<void> {
    await this.client?.end().catch(() => undefined);
  }
}
