import { useTranslation } from 'react-i18next';
import { Card, PageTitle, useMeta } from '@jso/ui';
import { formatAlmaty } from '@jso/shared';
import { api } from '../lib/api';

export function DashboardPage() {
  const { t } = useTranslation();
  const meta = useMeta(api);
  return (
    <div>
      <PageTitle>{t('admin.dashboard')}</PageTitle>
      <Card>
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-slate-500">Mode</dt>
            <dd className="font-medium">{meta.data?.mode}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Version</dt>
            <dd className="font-medium">{meta.data?.version}</dd>
          </div>
          <div>
            <dt className="text-slate-500">{t('common.serverTime')}</dt>
            <dd className="font-medium">
              {meta.data ? `${formatAlmaty(meta.data.serverTime)} (${t('common.almatyTime')})` : '—'}
            </dd>
          </div>
        </dl>
      </Card>
    </div>
  );
}
