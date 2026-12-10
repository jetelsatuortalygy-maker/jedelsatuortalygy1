import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Field, Input, Textarea, useErrorText } from '@jso/ui';
import type { CompanyInfo, NotaryInfo } from '@jso/shared';
import { api } from '../lib/api';

const LANGS = ['ru', 'kk', 'en', 'zh'] as const;
type Lang = (typeof LANGS)[number];
const emptyLocalized = (): Record<Lang, string> => ({ ru: '', kk: '', en: '', zh: '' });

export const EMPTY_COMPANY: CompanyInfo = {
  name: '',
  address: '',
  phone: '',
  email: '',
  hours: '',
  whatsapp: '',
  telegram: '',
  mapUrl: '',
  about: emptyLocalized(),
  status: emptyLocalized(),
};
export const EMPTY_NOTARY: NotaryInfo = { name: '', address: '', phone: '', hours: '', mapUrl: '', note: '' };

/** A stored value merged over the empty one: a partial or old row still opens every field. */
function withDefaults<T extends object>(empty: T, stored: unknown): T {
  if (!stored || typeof stored !== 'object') return empty;
  const s = stored as Record<string, unknown>;
  const out: Record<string, unknown> = { ...(empty as Record<string, unknown>) };
  for (const k of Object.keys(empty)) {
    const e = (empty as Record<string, unknown>)[k];
    const v = s[k];
    if (typeof e === 'string') out[k] = typeof v === 'string' ? v : '';
    else if (e && typeof e === 'object')
      out[k] = { ...(e as object), ...(v && typeof v === 'object' ? (v as object) : {}) };
  }
  return out as T;
}

function useSaver(key: 'company' | 'notary') {
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(value: unknown) {
    setMsg(null);
    setBusy(true);
    try {
      await api.put('/admin/operator', { [key]: value });
      await qc.invalidateQueries({ queryKey: ['admin', 'operator'] });
      setMsg({ tone: 'green', text: t('admin.common.saved') });
    } catch (e) {
      setMsg({ tone: 'red', text: errText(e) });
    } finally {
      setBusy(false);
    }
  }
  return { msg, busy, save };
}

/** «Компания (для сайта)» (docs/09 §3.8): shown on /about, on the home page, in the footer and next to the requisites. */
export function CompanyCard({ stored, owner }: { stored: unknown; owner: boolean }) {
  const { t } = useTranslation();
  const [c, setC] = useState<CompanyInfo>(EMPTY_COMPANY);
  const { msg, busy, save } = useSaver('company');
  useEffect(() => setC(withDefaults(EMPTY_COMPANY, stored)), [stored]);
  const line = (k: Exclude<keyof CompanyInfo, 'about' | 'status'>, label: string) => (
    <Field label={label}>
      <Input
        value={c[k]}
        disabled={!owner}
        onChange={(e) => setC({ ...c, [k]: e.target.value })}
        data-testid={`company-${k}`}
      />
    </Field>
  );
  return (
    <Card>
      <div data-testid="company-settings">
        <h2 className="text-h4 text-ink">{t('pt.admin.company.title')}</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {line('name', t('pt.admin.company.name'))}
          {line('address', t('pt.about.address'))}
          {line('phone', t('pt.about.phone'))}
          {line('email', t('pt.about.email'))}
          {line('hours', t('pt.about.hours'))}
          {line('mapUrl', t('pt.admin.company.mapUrl'))}
          {line('whatsapp', t('pt.about.whatsapp'))}
          {line('telegram', t('pt.about.telegram'))}
        </div>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">{t('pt.admin.company.status')}</legend>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            {LANGS.map((l) => (
              <Field key={l} label={l.toUpperCase()}>
                <Input
                  value={c.status[l]}
                  disabled={!owner}
                  onChange={(e) => setC({ ...c, status: { ...c.status, [l]: e.target.value } })}
                  data-testid={`company-status-${l}`}
                />
              </Field>
            ))}
          </div>
        </fieldset>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">{t('pt.admin.company.about')}</legend>
          <div className="mt-2 grid gap-3 md:grid-cols-2">
            {LANGS.map((l) => (
              <Field key={l} label={l.toUpperCase()}>
                <Textarea
                  rows={4}
                  value={c.about[l]}
                  disabled={!owner}
                  onChange={(e) => setC({ ...c, about: { ...c.about, [l]: e.target.value } })}
                  data-testid={`company-about-${l}`}
                />
              </Field>
            ))}
          </div>
        </fieldset>
        {msg && (
          <div className="mt-3">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        {owner && (
          <Button className="mt-3" loading={busy} onClick={() => void save(c)} data-testid="company-save">
            {t('common.save')}
          </Button>
        )}
      </div>
    </Card>
  );
}

/** «Нотариус по умолчанию» (docs/09 §3.6): the winner sees it at once; the meeting may still name another notary. */
export function NotaryCard({ stored, owner }: { stored: unknown; owner: boolean }) {
  const { t } = useTranslation();
  const [n, setN] = useState<NotaryInfo>(EMPTY_NOTARY);
  const { msg, busy, save } = useSaver('notary');
  useEffect(() => setN(withDefaults(EMPTY_NOTARY, stored)), [stored]);
  const line = (k: keyof NotaryInfo, label: string) => (
    <Field label={label}>
      <Input
        value={n[k]}
        disabled={!owner}
        onChange={(e) => setN({ ...n, [k]: e.target.value })}
        data-testid={`notary-${k}`}
      />
    </Field>
  );
  return (
    <Card>
      <div data-testid="notary-settings">
        <h2 className="text-h4 text-ink">{t('pt.admin.notary.title')}</h2>
        <p className="mt-1 text-sm text-slate-600">{t('pt.admin.notary.hint')}</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {line('name', t('pt.admin.notary.name'))}
          {line('address', t('pt.about.address'))}
          {line('phone', t('pt.notary.phone'))}
          {line('hours', t('pt.notary.hours'))}
          {line('mapUrl', t('pt.admin.company.mapUrl'))}
          {line('note', t('pt.admin.notary.note'))}
        </div>
        {msg && (
          <div className="mt-3">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        {owner && (
          <Button className="mt-3" loading={busy} onClick={() => void save(n)} data-testid="notary-save">
            {t('common.save')}
          </Button>
        )}
      </div>
    </Card>
  );
}
