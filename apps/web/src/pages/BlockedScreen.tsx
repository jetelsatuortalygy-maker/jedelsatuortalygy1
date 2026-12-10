import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button, Card, formatDateTime } from '@jso/ui';
import { api, clearBlocked, type Blocked } from '../lib/api';

/** Reasons written by the system are codes; reasons written by an admin are shown as they are. */
const KNOWN = ['SELLER_REFUSAL', 'SELLER_SILENCE', 'BUYER_DEFAULT', 'BANNED'];

/** The refusal screen: why access is closed, until when, and whom to contact (docs/01 §6). */
export function BlockedScreen({ blocked }: { blocked: Blocked }) {
  const { t } = useTranslation();
  const operator = useQuery({ queryKey: ['operator'], queryFn: () => api.get<{ support?: { phone?: string; email?: string; hours?: string } }>('/operator'), retry: false });
  const support = operator.data?.support;
  return (
    <div className="mx-auto max-w-lg py-8" data-testid="blocked-screen">
      <Card>
        <div className="text-4xl">⛔</div>
        <h1 className="mt-2 text-xl font-bold text-slate-900">{t('security.blocked.title')}</h1>
        <p className="mt-2 text-sm text-slate-600">
          {t(
            `security.blocked.subject.${['IIN', 'BIN', 'IP', 'EDS', 'PHONE', 'PASSPORT'].includes(blocked.subjectType) ? blocked.subjectType : 'IIN'}`,
          )}
        </p>
        <dl className="mt-4 space-y-2 text-sm">
          <div>
            <dt className="text-slate-500">{t('security.blocked.reason')}</dt>
            <dd className="font-medium text-slate-900" data-testid="blocked-reason">
              {KNOWN.includes(blocked.reason) ? t(`security.banReason.${blocked.reason}`) : blocked.reason || '—'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('security.blocked.until')}</dt>
            <dd className="font-medium text-slate-900" data-testid="blocked-until">
              {blocked.until ? formatDateTime(blocked.until) : t('security.blocked.permanent')}
            </dd>
          </div>
        </dl>
        <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm">
          <div className="font-semibold">{t('security.blocked.appeal')}</div>
          <p className="mt-1 text-slate-600">{t('security.blocked.appealText')}</p>
          {support && (
            <ul className="mt-2 space-y-0.5 text-slate-800" data-testid="blocked-contacts">
              {support.phone && <li>☎ {support.phone}</li>}
              {support.email && <li>✉ {support.email}</li>}
              {support.hours && <li>🕘 {support.hours}</li>}
            </ul>
          )}
        </div>
        <Button variant="secondary" className="mt-4" onClick={clearBlocked} data-testid="blocked-back">
          {t('security.blocked.back')}
        </Button>
      </Card>
    </div>
  );
}
