import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Input, PageTitle, Select, Table, Td, formatDateTime } from '@jso/ui';
import { api } from '../lib/api';

interface UserRow {
  id: string;
  fullName: string;
  maskedIin: string | null;
  isResident: boolean;
  maskedPhone: string | null;
  status: string;
  roles: string[];
  /** Stage 14: NONE (phone only) | PENDING | VERIFIED | REJECTED. */
  kycStatus?: string;
  createdAt: string;
}

const kycTone = (s: string) =>
  s === 'VERIFIED' ? 'green' : s === 'REJECTED' ? 'red' : s === 'PENDING' ? 'blue' : 'yellow';

export const statusTone = (s: string) => (s === 'ACTIVE' ? 'green' : s === 'FROZEN' ? 'yellow' : 'red');

export function UsersPage() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [kyc, setKyc] = useState('');
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({
    page: String(page),
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(status ? { status } : {}),
    ...(kyc ? { kyc } : {}),
  });
  const q = useQuery({
    queryKey: ['admin', 'users', qs.toString()],
    queryFn: () => api.get<{ total: number; items: UserRow[] }>(`/admin/users?${qs}`),
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / 50));
  return (
    <div>
      <PageTitle>{t('admin.menu.users')}</PageTitle>
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          className="max-w-xs"
          placeholder={t('admin.users.searchHint')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          data-testid="users-search"
        />
        <Select
          className="max-w-[12rem]"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('admin.common.all')}</option>
          {['ACTIVE', 'FROZEN', 'BANNED'].map((s) => (
            <option key={s} value={s}>
              {t(`auth.status.user.${s}`)}
            </option>
          ))}
        </Select>
        <Select
          className="max-w-[12rem]"
          value={kyc}
          onChange={(e) => {
            setKyc(e.target.value);
            setPage(1);
          }}
          data-testid="users-kyc"
        >
          <option value="">{t('kyc.admin.anyKyc')}</option>
          {['NONE', 'PENDING', 'VERIFIED', 'REJECTED'].map((s) => (
            <option key={s} value={s}>
              {t(`kyc.status.${s}`)}
            </option>
          ))}
        </Select>
        <span className="self-center text-sm text-slate-500">
          {t('admin.common.total', { n: q.data?.total ?? 0 })}
        </span>
      </div>
      <Table
        head={[
          t('auth.cabinet.fullName'),
          t('auth.cabinet.iin'),
          t('auth.cabinet.phone'),
          t('auth.cabinet.status'),
          t('kyc.card.title'),
          t('admin.users.roles'),
          t('admin.common.created'),
        ]}
      >
        {(q.data?.items ?? []).map((u) => (
          <tr key={u.id} className="hover:bg-slate-50">
            <Td>
              <Link to={`/users/${u.id}`} className="font-medium text-brand-700">
                {u.fullName}
              </Link>
              {!u.isResident && <Badge className="ml-2">{t('auth.cabinet.nonResident')}</Badge>}
            </Td>
            <Td className="font-mono">{u.maskedIin ?? '—'}</Td>
            <Td className="font-mono">{u.maskedPhone ?? '—'}</Td>
            <Td>
              <Badge tone={statusTone(u.status)}>{t(`auth.status.user.${u.status}`)}</Badge>
            </Td>
            <Td>
              <Badge tone={kycTone(u.kycStatus ?? 'VERIFIED')}>
                {t(`kyc.status.${u.kycStatus ?? 'VERIFIED'}`)}
              </Badge>
            </Td>
            <Td>{u.roles.map((r) => t(`auth.status.role.${r}`)).join(', ') || '—'}</Td>
            <Td className="whitespace-nowrap">{formatDateTime(u.createdAt)}</Td>
          </tr>
        ))}
      </Table>
      {pages > 1 && (
        <div className="mt-3 flex items-center gap-2 text-sm">
          <button
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
            className="rounded border px-2 py-1 disabled:opacity-40"
          >
            ‹
          </button>
          {page} / {pages}
          <button
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
            className="rounded border px-2 py-1 disabled:opacity-40"
          >
            ›
          </button>
        </div>
      )}
    </div>
  );
}
