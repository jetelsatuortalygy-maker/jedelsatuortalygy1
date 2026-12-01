import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, PageTitle, Table, Td, formatDateTime, useMeta } from '@jso/ui';
import { api } from '../lib/api';

interface DemoAccountRow {
  key: string;
  fullName: string;
  iin: string | null;
  cert: string | null;
  phone: string;
  roles: string[];
  status: string;
}

/** Demo tools: all seed accounts with their ИИН/phones and the SMS inbox (demo mode only). */
export function DemoPage() {
  const { t } = useTranslation();
  const meta = useMeta(api);
  const demo = meta.data?.mode === 'demo';
  const accounts = useQuery({
    queryKey: ['demo', 'accounts'],
    queryFn: () => api.get<DemoAccountRow[]>('/demo/accounts'),
    enabled: demo,
  });
  const sms = useQuery({
    queryKey: ['demo', 'sms', 'page'],
    queryFn: () =>
      api.get<Array<{ id: string; phone: string; text: string; createdAt: string }>>('/demo/sms'),
    enabled: demo,
    refetchInterval: 3000,
  });
  const qc = useQueryClient();
  const psp = useQuery({
    queryKey: ['demo', 'psp'],
    queryFn: () => api.get<{ refundFail: boolean }>('/admin/demo/psp'),
    enabled: demo,
  });
  if (!demo) return <Alert tone="gray">DEMO_ONLY</Alert>;
  return (
    <div className="space-y-4">
      <PageTitle>{t('admin.menu.demo')}</PageTitle>
      <Alert tone="yellow">{t('auth.demo.hint')}</Alert>
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold">{t('wallet.admin.demo.pspTitle')}</h2>
          <Badge tone={psp.data?.refundFail ? 'red' : 'green'}>
            <span data-testid="psp-refund-mode" data-fail={!!psp.data?.refundFail}>
              {t(psp.data?.refundFail ? 'wallet.admin.demo.refundFailOn' : 'wallet.admin.demo.refundFailOff')}
            </span>
          </Badge>
          <Button
            size="sm"
            variant="secondary"
            data-testid="psp-refund-toggle"
            onClick={async () => {
              const next = await api.post<{ refundFail: boolean }>('/admin/demo/psp', {
                refundFail: !psp.data?.refundFail,
              });
              qc.setQueryData(['demo', 'psp'], next);
            }}
          >
            {t('wallet.admin.demo.toggle')}
          </Button>
        </div>
      </Card>
      <h2 className="font-semibold">{t('auth.demo.accounts')}</h2>
      <Table
        head={[
          '',
          t('auth.cabinet.fullName'),
          'ИИН / ЭЦП',
          t('auth.cabinet.phone'),
          t('admin.users.roles'),
          t('auth.cabinet.status'),
        ]}
      >
        {(accounts.data ?? []).map((a) => (
          <tr key={a.key}>
            <Td className="font-mono text-xs">{a.key}</Td>
            <Td>{a.fullName}</Td>
            <Td className="font-mono">{a.iin ?? a.cert}</Td>
            <Td className="font-mono">{a.phone}</Td>
            <Td>{a.roles.map((r) => t(`auth.status.role.${r}`)).join(', ') || '—'}</Td>
            <Td>{t(`auth.status.user.${a.status}`)}</Td>
          </tr>
        ))}
      </Table>
      <h2 className="font-semibold">{t('auth.demo.sms')}</h2>
      <Card>
        <ul className="divide-y divide-slate-100 text-sm">
          {(sms.data ?? []).map((m) => (
            <li key={m.id} className="py-2">
              <span className="font-mono text-slate-500">{m.phone}</span> ·{' '}
              <span className="text-xs text-slate-400">{formatDateTime(m.createdAt)}</span>
              <div>{m.text}</div>
            </li>
          ))}
        </ul>
        {sms.data?.length === 0 && <p className="text-sm text-slate-500">{t('auth.demo.noSms')}</p>}
      </Card>
    </div>
  );
}
