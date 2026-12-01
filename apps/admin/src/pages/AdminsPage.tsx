import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Field, Input, PageTitle, Table, Td, useErrorText } from '@jso/ui';
import { api } from '../lib/api';
import { useAdminMe, useIsOwner } from '../lib/auth';

interface AdminRow {
  id: string;
  fullName: string;
  maskedIin: string | null;
  roles: string[];
  mfaEnabled: boolean;
}

export function AdminsPage() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const owner = useIsOwner();
  const me = useAdminMe().data;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'admins'], queryFn: () => api.get<AdminRow[]>('/admin/admins') });
  const [iin, setIin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const set = (rows: AdminRow[]) => qc.setQueryData(['admin', 'admins'], rows);
  async function grant(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      set(await api.post<AdminRow[]>('/admin/admins', { iin }));
      setIin('');
    } catch (x) {
      setErr(errText(x));
    }
  }
  async function revoke(id: string) {
    setErr(null);
    try {
      set(await api.del<AdminRow[]>(`/admin/admins/${id}`));
    } catch (x) {
      setErr(errText(x));
    }
  }
  return (
    <div className="space-y-3">
      <PageTitle>{t('admin.menu.admins')}</PageTitle>
      {!owner && <Alert tone="gray">{t('admin.common.ownerOnly')}</Alert>}
      <Table
        head={[
          t('auth.cabinet.fullName'),
          t('auth.cabinet.iin'),
          t('admin.users.roles'),
          t('admin.admins.mfa'),
          '',
        ]}
      >
        {(q.data ?? []).map((a) => (
          <tr key={a.id}>
            <Td>{a.fullName}</Td>
            <Td className="font-mono">{a.maskedIin ?? '—'}</Td>
            <Td>{a.roles.map((r) => t(`auth.status.role.${r}`)).join(', ')}</Td>
            <Td>
              <Badge tone={a.mfaEnabled ? 'green' : 'yellow'}>
                {a.mfaEnabled ? t('admin.admins.mfaOn') : t('admin.admins.mfaOff')}
              </Badge>
            </Td>
            <Td>
              {owner && a.id !== me?.id && !a.roles.includes('OWNER') && (
                <Button size="sm" variant="danger" onClick={() => void revoke(a.id)}>
                  {t('admin.admins.revoke')}
                </Button>
              )}
            </Td>
          </tr>
        ))}
      </Table>
      {err && <Alert tone="red">{err}</Alert>}
      {owner && (
        <Card>
          <form onSubmit={(e) => void grant(e)} className="flex flex-wrap items-end gap-2">
            <div className="min-w-[14rem] flex-1">
              <Field label={t('admin.admins.grant')} hint={t('admin.admins.grantHint')}>
                <Input
                  value={iin}
                  onChange={(e) => setIin(e.target.value.replace(/\D/g, '').slice(0, 12))}
                  inputMode="numeric"
                  placeholder="ИИН"
                  data-testid="grant-iin"
                />
              </Field>
            </div>
            <Button type="submit" disabled={iin.length !== 12}>
              {t('admin.admins.grant')}
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
