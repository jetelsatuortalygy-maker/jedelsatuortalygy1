import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, PageTitle, Table, Td, formatDateTime, useMeta } from '@jso/ui';
import { api } from '../lib/api';
import { useReasonDialog } from '../lib/useReason';
import { statusTone } from './UsersPage';
import { BanDialog, RelationsCard } from './security/SanctionsPage';
import { AdjustmentDialog } from './security/MoneyDialogs';

interface UserCard {
  id: string;
  fullName: string;
  maskedIin: string | null;
  isResident: boolean;
  birthDate: string | null;
  verifiedAt: string | null;
  status: string;
  frozenReason: string | null;
  roles: string[];
  lang: string;
  createdAt: string;
  phones: Array<{ id: string; masked: string; isPrimary: boolean; verifiedAt: string | null }>;
  organizations: Array<{
    memberId: string;
    orgId: string;
    name: string;
    role: string;
    status: string;
    validUntil: string | null;
    kind?: 'COMPANY' | 'BANK';
  }>;
  consents: Array<{
    type: string;
    version: number;
    lang: string;
    acceptedAt: string;
    method?: string;
    phoneMasked?: string | null;
    ip?: string | null;
  }>;
  /** Stage 14: the анкета block. */
  kyc?: {
    status: string;
    submittedAt: string | null;
    reviewedAt: string | null;
    rejectReason: string | null;
    rejectComment: string | null;
    country: string | null;
    maskedPassport: string | null;
    verificationId: string | null;
  };
  sessions: Array<{
    id: string;
    kind: string;
    ip: string | null;
    userAgent: string | null;
    lastSeenAt: string;
  }>;
  verifications: Array<{
    id: string;
    kind: string;
    status: string;
    provider: string;
    errorCode: string | null;
    createdAt: string;
  }>;
}

export function UserCardPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['admin', 'user', id],
    queryFn: () => api.get<UserCard>(`/admin/users/${id}`),
  });
  const [revealed, setRevealed] = useState<{ iin: string | null; phone: string | null } | null>(null);
  const reason = useReasonDialog();
  const meta = useMeta(api);
  const [dialog, setDialog] = useState<'ban' | 'adjust' | null>(null);
  const [banOrg, setBanOrg] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const u = q.data;
  if (!u) return null;
  return (
    <div className="space-y-4">
      <PageTitle
        actions={
          <Link to="/users" className="text-sm text-brand-700">
            ← {t('admin.menu.users')}
          </Link>
        }
      >
        {u.fullName}
      </PageTitle>
      <div className="flex flex-wrap gap-2" data-testid="user-actions">
        <Button size="sm" variant="danger" onClick={() => setDialog('ban')} data-testid="user-ban">
          {t('security.admin.sanctions.banUser')}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setDialog('adjust')} data-testid="user-adjust">
          {t('security.admin.money.adjustOpen')}
        </Button>
        {meta.data?.mode === 'demo' && (
          <Button
            size="sm"
            variant="secondary"
            data-testid="lift-cooldown"
            onClick={() => void api.post(`/admin/users/${u.id}/demo/lift-payout-cooldown`).then(() => setNote(t('security.admin.money.cooldownLifted')))}
          >
            {t('security.admin.money.liftCooldown')}
          </Button>
        )}
      </div>
      {note && (
        <div data-testid="user-note">
          <Alert tone="green">{note}</Alert>
        </div>
      )}
      {dialog === 'ban' && (
        <BanDialog
          target={{ subjectType: 'IIN', userId: u.id }}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setNote(t('security.admin.sanctions.banDone'));
            void q.refetch();
          }}
        />
      )}
      {banOrg && (
        <BanDialog
          target={{ subjectType: 'BIN', orgId: banOrg }}
          onClose={() => setBanOrg(null)}
          onDone={() => {
            setBanOrg(null);
            setNote(t('security.admin.sanctions.banDone'));
            void q.refetch();
          }}
        />
      )}
      {dialog === 'adjust' && (
        <AdjustmentDialog
          userId={u.id}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setNote(t('security.admin.money.requestSent'));
          }}
        />
      )}
      {u.status !== 'ACTIVE' && (
        <Alert tone={u.status === 'BANNED' ? 'red' : 'yellow'} title={t(`auth.status.user.${u.status}`)}>
          {u.frozenReason}
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-slate-500">{t('auth.cabinet.iin')}</dt>
            <dd className="font-mono" data-testid="user-iin">
              {revealed?.iin ?? u.maskedIin ?? '—'}
            </dd>
            <dt className="text-slate-500">{t('auth.cabinet.phone')}</dt>
            <dd className="font-mono">
              {revealed?.phone ?? u.phones.find((p) => p.isPrimary)?.masked ?? '—'}
            </dd>
            <dt className="text-slate-500">{t('auth.cabinet.residency')}</dt>
            <dd>{u.isResident ? t('auth.cabinet.resident') : t('auth.cabinet.nonResident')}</dd>
            <dt className="text-slate-500">{t('auth.cabinet.status')}</dt>
            <dd>
              <Badge tone={statusTone(u.status)}>{t(`auth.status.user.${u.status}`)}</Badge>
            </dd>
            {u.kyc && (
              <>
                <dt className="text-slate-500">{t('kyc.card.title')}</dt>
                <dd data-testid="user-kyc">
                  <Badge
                    tone={
                      u.kyc.status === 'VERIFIED'
                        ? 'green'
                        : u.kyc.status === 'REJECTED'
                          ? 'red'
                          : u.kyc.status === 'PENDING'
                            ? 'blue'
                            : 'yellow'
                    }
                  >
                    {t(`kyc.status.${u.kyc.status}`)}
                  </Badge>
                  {u.kyc.verificationId && u.kyc.status !== 'NONE' && (
                    <Link
                      to={`/verifications/kyc/${u.kyc.verificationId}`}
                      className="ml-2 text-brand-700 underline"
                    >
                      {t('kyc.admin.open')}
                    </Link>
                  )}
                  {u.kyc.status === 'REJECTED' && u.kyc.rejectReason && (
                    <div className="text-xs text-slate-500">
                      {t(`kyc.reason.${u.kyc.rejectReason}`)}
                      {u.kyc.rejectComment ? ` — ${u.kyc.rejectComment}` : ''}
                    </div>
                  )}
                </dd>
                {u.kyc.maskedPassport && (
                  <>
                    <dt className="text-slate-500">{t('kyc.form.passportNo')}</dt>
                    <dd className="font-mono">
                      {u.kyc.maskedPassport} · {u.kyc.country}
                    </dd>
                  </>
                )}
              </>
            )}
            <dt className="text-slate-500">{t('admin.users.roles')}</dt>
            <dd>{u.roles.map((r) => t(`auth.status.role.${r}`)).join(', ') || '—'}</dd>
            <dt className="text-slate-500">{t('common.language')}</dt>
            <dd>{u.lang}</dd>
            <dt className="text-slate-500">{t('admin.common.created')}</dt>
            <dd>{formatDateTime(u.createdAt)}</dd>
          </dl>
          {!revealed && (
            <div className="mt-3">
              <Button
                size="sm"
                variant="secondary"
                data-testid="reveal"
                onClick={() =>
                  reason.ask(t('admin.users.reveal'), async (r) =>
                    setRevealed(await api.post(`/admin/users/${u.id}/reveal`, { reason: r })),
                  )
                }
              >
                {t('admin.users.reveal')}
              </Button>
              <p className="mt-1 text-xs text-slate-500">{t('admin.users.revealNote')}</p>
            </div>
          )}
        </Card>
        <Card>
          <h2 className="mb-2 font-semibold">{t('auth.cabinet.companies')}</h2>
          {u.organizations.length === 0 ? (
            <p className="text-sm text-slate-500">{t('common.empty')}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {u.organizations.map((o) => (
                <li key={o.memberId} className="flex justify-between gap-2">
                  <span>
                    <Link className="text-brand-700" to={`/organizations/${o.orgId}`}>
                      {o.name}
                    </Link>{' '}
                    · {t(`auth.status.role.${o.role}`)}
                    {o.kind === 'BANK' && (
                      <Badge tone="blue" icon="landmark" className="ml-1">
                        {t('bank.term')}
                      </Badge>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge>{t(`auth.status.member.${o.status}`)}</Badge>
                    <button type="button" className="text-xs text-red-700 underline" onClick={() => setBanOrg(o.orgId)} data-testid="org-ban">
                      {t('security.admin.sanctions.banCompany')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <h2 className="mb-2 mt-4 font-semibold">{t('admin.users.consents')}</h2>
          <ul className="space-y-1 text-sm">
            {u.consents.map((c, i) => (
              <li key={i}>
                {c.type} v{c.version} ({c.lang}) — {formatDateTime(c.acceptedAt)}
                {c.method === 'SMS_CODE' && (
                  <span className="ml-1 text-xs text-slate-500" data-testid="consent-sms">
                    · {t('kyc.admin.bySmsCode')} {c.phoneMasked ?? ''}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <RelationsCard kind="users" id={u.id} />
      <h2 className="font-semibold">{t('admin.users.verifications')}</h2>
      <Table
        head={[
          t('admin.verif.kind'),
          t('admin.verif.provider'),
          t('auth.cabinet.status'),
          t('admin.verif.error'),
          t('admin.common.created'),
        ]}
      >
        {u.verifications.map((v) => (
          <tr key={v.id}>
            <Td>{v.kind}</Td>
            <Td>{v.provider}</Td>
            <Td>{t(`auth.status.verification.${v.status}`)}</Td>
            <Td>{v.errorCode ?? '—'}</Td>
            <Td>{formatDateTime(v.createdAt)}</Td>
          </tr>
        ))}
      </Table>
      <h2 className="font-semibold">{t('admin.users.sessions')}</h2>
      <Table head={['', 'IP', 'User-Agent', t('auth.cabinet.lastSeen')]}>
        {u.sessions.map((s) => (
          <tr key={s.id}>
            <Td>{s.kind}</Td>
            <Td>{s.ip ?? '—'}</Td>
            <Td className="max-w-xs truncate">{s.userAgent ?? '—'}</Td>
            <Td>{formatDateTime(s.lastSeenAt)}</Td>
          </tr>
        ))}
      </Table>
      {reason.dialog}
    </div>
  );
}
