import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Field, Input, PageTitle, useErrorText } from '@jso/ui';
import { api } from '../lib/api';
import { useIsOwner } from '../lib/auth';
import { PaymentRequisitesCard, useManualMode } from './money/ManualMoney';
import { CompanyCard, NotaryCard } from './CompanyCards';

/** Keys with their own forms (stage 16): the generic list leaves them out. */
const OWN_FORMS = ['company', 'notary'];

/** Operator requisites: flat string fields (legal name, БИН, address, bank, support contacts). */
export function OperatorPage() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const owner = useIsOwner();
  const manual = useManualMode();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['admin', 'operator'],
    queryFn: () => api.get<Record<string, unknown>>('/admin/operator'),
  });
  const [form, setForm] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  useEffect(() => {
    if (q.data)
      setForm(
        Object.fromEntries(
          Object.entries(q.data)
            .filter(([k]) => !OWN_FORMS.includes(k))
            .map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]),
        ),
      );
  }, [q.data]);
  async function save() {
    setMsg(null);
    try {
      const body = Object.fromEntries(
        Object.entries(form).map(([k, v]) => {
          const orig = q.data?.[k];
          if (typeof orig === 'string' || orig === undefined) return [k, v];
          try {
            return [k, JSON.parse(v) as unknown];
          } catch {
            return [k, v];
          }
        }),
      );
      await api.put('/admin/operator', body);
      await qc.invalidateQueries({ queryKey: ['admin', 'operator'] });
      setMsg({ tone: 'green', text: t('admin.common.saved') });
    } catch (e) {
      setMsg({ tone: 'red', text: errText(e) });
    }
  }
  return (
    <div className="space-y-3">
      <PageTitle>{t('admin.menu.operator')}</PageTitle>
      <Alert tone="yellow">{t('admin.operator.note')}</Alert>
      {/* Stage 15: the recipient requisites have their own card: changed only with the owner's code and a second admin. */}
      {manual && <PaymentRequisitesCard />}
      {!owner && <Alert tone="gray">{t('admin.common.ownerOnly')}</Alert>}
      {/* Stage 16 (docs/09 §3.6, §3.8): the company on the site and the default notary, field by field. */}
      {q.data && <CompanyCard stored={q.data.company} owner={owner} />}
      {q.data && <NotaryCard stored={q.data.notary} owner={owner} />}
      <Card>
        <div className="grid gap-3 md:grid-cols-2">
          {Object.keys(form).map((k) => (
            <Field key={k} label={k}>
              <Input
                value={form[k]}
                disabled={!owner}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
            </Field>
          ))}
        </div>
        {msg && (
          <div className="mt-3">
            <Alert tone={msg.tone}>{msg.text}</Alert>
          </div>
        )}
        {owner && (
          <Button className="mt-3" onClick={() => void save()} data-testid="operator-save">
            {t('common.save')}
          </Button>
        )}
      </Card>
    </div>
  );
}
