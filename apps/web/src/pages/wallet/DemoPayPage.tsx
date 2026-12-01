import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Money, Spinner, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';

interface DemoPayment {
  id: string;
  amountTiyn: number;
  description: string;
  status: string;
  returnUrl: string;
}

/** Simulated Freedom Pay form (demo mode only, docs/05): four outcomes to try every payment path. */
export function DemoPayPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const errText = useErrorText();
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['demo-pay', id], queryFn: () => api.get<DemoPayment>(`/demo/pay/${id}`), retry: false });
  if (q.isLoading) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!q.data) return <Alert tone="red">{t('wallet.demoPay.notFound')}</Alert>;
  const p = q.data;

  async function act(action: 'success' | 'fail' | 'delayed' | 'double') {
    setBusy(action);
    setErr(null);
    try {
      const r = await api.post<{ returnUrl: string }>(`/demo/pay/${id}`, { action });
      setDone(true);
      window.location.assign(r.returnUrl || p.returnUrl || '/');
    } catch (e) {
      setErr(errText(e));
      setBusy(null);
    }
  }
  const buttons = [
    { a: 'success', variant: 'primary' },
    { a: 'fail', variant: 'danger' },
    { a: 'delayed', variant: 'secondary' },
    { a: 'double', variant: 'secondary' },
  ] as const;
  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-xl font-semibold">{t('wallet.demoPay.title')}</h1>
      <Alert tone="yellow">{t('wallet.demoPay.note')}</Alert>
      <Card>
        <div className="text-sm text-slate-500">{t('wallet.demoPay.amount')}</div>
        <Money tiyn={p.amountTiyn} className="text-3xl font-bold" />
        <div className="mt-3 text-sm text-slate-500">{t('wallet.demoPay.purpose')}</div>
        <div className="text-sm" data-testid="demo-pay-purpose">
          {p.description}
        </div>
        {p.status !== 'PENDING' && !done && (
          <div className="mt-3">
            <Alert tone="gray">{t('wallet.demoPay.alreadyDone')}</Alert>
          </div>
        )}
        {done && (
          <div className="mt-3">
            <Alert tone="green">{t('wallet.demoPay.done')}</Alert>
          </div>
        )}
        {err && (
          <div className="mt-3">
            <Alert tone="red">{err}</Alert>
          </div>
        )}
        <div className="mt-4 grid gap-2">
          {buttons.map((b) => (
            <Button key={b.a} variant={b.variant} loading={busy === b.a} disabled={!!busy || done} onClick={() => void act(b.a)} data-testid={`demo-pay-${b.a}`}>
              {t(`wallet.demoPay.${b.a}`)}
            </Button>
          ))}
        </div>
        {p.returnUrl && (
          <a href={p.returnUrl} className="mt-3 inline-block text-sm text-brand-700">
            ← {t('wallet.demoPay.back')}
          </a>
        )}
      </Card>
    </div>
  );
}
