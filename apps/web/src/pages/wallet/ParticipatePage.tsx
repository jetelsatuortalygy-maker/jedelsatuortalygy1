import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Button, Card, Money, PageTitle, Spinner, currentLang, newIdempotencyKey, useErrorText } from '@jso/ui';
import { formatAlmaty, formatTenge } from '@jso/shared';
import { api } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { KycNotice, useKycAllows } from '../cabinet/KycCard';
import type { LotCard, ParticipationState } from '../../lib/types';
import { NotFoundPage } from '../NotFoundPage';
import { ManualPayDialog, useManualPayments } from './ManualPay';
import { openAgreement } from './TransferPayPage';
import { advanceFixed, useRules } from '../../lib/rules';
import { ExitButton, PostponedBanner } from '../auction/Postponed';

/** «Участие в лоте»: profile, rules, deposit amount, payment, admission (docs/04 этап 4). */
export function ParticipatePage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const returnedPayment = params.get('payment');
  const { t, i18n } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const [terms, setTerms] = useState(false);
  const [offer, setOffer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dialog, setDialog] = useState(false);
  const navigate = useNavigate();
  // Stage 15 («до ТОО»): a transfer by requisites instead of the card, or the balance.
  const manual = useManualPayments();

  // A card payment admits at once, so it needs a verified анкета (stage 14). A transfer only needs the анкета sent:
  // the admission waits for the administrator's check (docs/09 §1.3); paying from the balance admits at once.
  const payNeeds = manual ? ('APPLY' as const) : ('ADMIT' as const);
  const kycOk = useKycAllows(payNeeds);
  const kycAdmit = useKycAllows('ADMIT');
  const kycStatus = useMe().data?.kycStatus;
  const fixedAdvance = advanceFixed(useRules().data);
  const lot = useQuery({
    queryKey: ['lot', id, i18n.language],
    queryFn: () => api.get<LotCard>(`/lots/${id}?lang=${currentLang()}`),
    retry: false,
  });
  const auctionId = lot.data?.auction?.id;
  const stateKey = ['participation', auctionId, i18n.language];
  const state = useQuery({
    queryKey: stateKey,
    queryFn: () => api.get<ParticipationState>(`/auctions/${auctionId}/participation?lang=${currentLang()}`),
    enabled: !!auctionId,
    // While the bank has not confirmed, keep asking: the page updates by itself.
    // A transfer by requisites waits for a person, so it is asked less often.
    refetchInterval: (q) =>
      q.state.data?.payment?.status === 'PENDING' || ['PENDING', 'PROCESSING'].includes(q.state.data?.refund?.status ?? '')
        ? q.state.data?.payment?.transfer
          ? 10_000
          : 2000
        : false,
  });

  // The browser came back from the payment page: the server checks the payment with the provider itself.
  useEffect(() => {
    if (!returnedPayment || !auctionId) return;
    void api
      .post(`/payments/${returnedPayment}/sync`)
      .catch(() => undefined)
      .finally(() => void qc.invalidateQueries({ queryKey: ['participation', auctionId] }));
  }, [returnedPayment, auctionId, qc]);

  if (lot.isLoading || (auctionId && state.isLoading)) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!lot.data || !auctionId || !state.data) return <NotFoundPage />;
  const s = state.data;
  const p = s.participation;

  async function pay() {
    setBusy(true);
    setErr(null);
    try {
      const part = p ?? (await api.post<{ id: string }>(`/auctions/${auctionId}/participation?lang=${currentLang()}`, { acceptDepositTerms: true, acceptPublicOffer: true }));
      const d = await api.post<{ redirectUrl: string }>(`/participations/${part.id}/deposit`, {}, newIdempotencyKey());
      window.location.assign(d.redirectUrl);
    } catch (e) {
      setErr(errText(e));
      void qc.invalidateQueries({ queryKey: ['participation', auctionId] });
      setBusy(false);
    }
  }

  const reasonText = (r: string | null) =>
    r === 'EXIT_AFTER_POSTPONE' ? t('pt.exit.done') : r ? t(`wallet.participate.reasons.${r}`, { defaultValue: r }) : '';
  const payStatus = s.payment?.status;
  const canPay = (!p || p.status === 'PENDING_PAYMENT') && s.admissionOpen && !s.blocked && kycOk;
  // Stage 15: an open transfer (waiting for the receipt or on review) is continued on its own page.
  const transfer = payStatus === 'PENDING' ? s.payment?.transfer : null;
  const openTransfer = transfer && ['AWAITING_RECEIPT', 'ON_REVIEW'].includes(transfer.status) ? transfer : null;
  const applyBody = { acceptDepositTerms: true, acceptPublicOffer: true };
  const refresh = () => void qc.invalidateQueries({ queryKey: ['participation', auctionId] });

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link to={`/lots/${s.lotId}`} className="text-sm text-brand-700">
        ← {t('wallet.participate.toLot')}
      </Link>
      <PageTitle>{t('wallet.participate.title')}</PageTitle>
      <Card>
        <div className="font-medium" data-testid="participate-lot">
          {s.lotTitle}
        </div>
        <div className="mt-1 text-sm text-slate-600">
          {t('wallet.participate.startsAt')}: {formatAlmaty(s.startsAt)}
        </div>
        {/* Stage 11: applications (deposits) are taken until the stop, the quorum is counted at that moment. */}
        <div className="mt-1 text-sm font-medium text-ink" data-testid="participate-until">
          {t('dutch.applicationsUntil', { when: formatAlmaty(s.admissionClosesAt) })}
        </div>
        {s.quorumMin > 1 && <div className="mt-1 text-[13px] text-slate-600">{t('dutch.quorumHint', { min: s.quorumMin })}</div>}
      </Card>
      {/* Stage 16 (docs/09 §3.6): the auction moved; the admitted keep their place and may leave with the advance. */}
      {s.postponed && ['SCHEDULED', 'DUTCH'].includes(s.auctionStatus) && (
        <PostponedBanner postponed={s.postponed} startsAt={s.startsAt} admissionClosesAt={s.admissionClosesAt} admitted={null} quorum={s.quorumMin} />
      )}

      {p?.status === 'ADMITTED' && (
        <Alert tone="green" title={t('wallet.participate.admitted')}>
          <div data-testid="admitted-name">{t('wallet.participate.yourName', { name: t('wallet.participate.pseudonym', { n: p.pseudonymNo }) })}</div>
          <div className="mt-1">{t('wallet.participate.admittedHint')}</div>
          <Link to="/cabinet/wallet" className="mt-2 inline-block font-medium underline">
            {t('wallet.participate.toWallet')}
          </Link>
          <Link to={`/lots/${s.lotId}/auction`} className="ml-4 mt-2 inline-block font-medium underline" data-testid="to-auction">
            {t('auction.page.openAuction')}
          </Link>
          {s.payment?.agreementId && (
            <button
              type="button"
              className="ml-4 mt-2 inline-block font-medium underline"
              onClick={() => void openAgreement(s.payment!.agreementId!).catch((x) => setErr(errText(x)))}
              data-testid="participate-agreement"
            >
              {t('pay.wallet.download')}
            </button>
          )}
        </Alert>
      )}
      {p?.status === 'ADMITTED' && s.exit?.allowed && (
        <Card>
          <p className="mb-3 text-sm text-ink-2">{t('pt.advance.refundTerms')}</p>
          <ExitButton participationId={p.id} amountTiyn={p.depositTiyn} onDone={refresh} />
        </Card>
      )}
      {p?.status === 'ADMITTED' && s.postponed && s.exit?.reason === 'DUTCH_FIX_BINDING' && (
        <Alert tone="blue">
          <span data-testid="exit-fixer">{t('pt.exit.fixer')}</span>
        </Alert>
      )}
      {p && ['HELD_RUNNER_UP', 'APPLIED_TO_DEAL', 'FORFEITED'].includes(p.status) && <Alert tone="blue">{t(`wallet.participationStatus.${p.status}`)}</Alert>}
      {p?.status === 'REJECTED' && (
        <Alert tone="red" title={t('wallet.participate.rejected')}>
          {reasonText(p.reason)}
        </Alert>
      )}
      {p?.status === 'REFUNDED' && (
        <Alert tone="gray" title={t('wallet.participate.refunded')}>
          {reasonText(p.reason)}
        </Alert>
      )}
      {s.refund && (
        <Alert
          tone={s.refund.status === 'SUCCEEDED' ? 'green' : 'yellow'}
          title={
            s.refund.status === 'SUCCEEDED'
              ? s.refund.destination === 'BALANCE'
                ? t('pay.wallet.toBalance')
                : t('wallet.participate.refunded')
              : t('wallet.participate.refundInProgress')
          }
        >
          <span data-testid="refund-status">
            <Money tiyn={s.refund.amountTiyn} /> · {t(`wallet.refundStatus.${s.refund.status}`)}
          </span>
        </Alert>
      )}

      {(!p || p.status === 'PENDING_PAYMENT') && (
        <>
          {/* Stage 14: the анкета decides who may apply and pay; the notice leads to it. */}
          {/* By transfer the анкета may still be on review: the notice then says the admission waits for the check. */}
          <KycNotice action={manual ? 'ADMIT' : payNeeds} />
          {s.blocked && !s.blocked.startsWith('KYC_') && <Alert tone="red">{t(`errors.${s.blocked}`)}</Alert>}
          {!s.admissionOpen && <Alert tone="yellow">{t('wallet.participate.closed')}</Alert>}
          <Card>
            <ol className="space-y-4 text-sm">
              <li className="flex items-start gap-2">
                {/* Stage 14: until the анкета is verified the step shows its status instead of «Профиль подтверждён». */}
                {!kycOk && kycStatus ? (
                  <>
                    <span className="text-amber-600">•</span>
                    <span data-testid="participate-kyc-step">
                      {t('kyc.card.title')}: {t(`kyc.status.${kycStatus}`)}
                    </span>
                  </>
                ) : (
                  <>
                    <span className={s.blocked === 'PROFILE_NOT_VERIFIED' ? 'text-red-600' : 'text-green-600'}>{s.blocked === 'PROFILE_NOT_VERIFIED' ? '✕' : '✓'}</span>
                    <span>{s.blocked === 'PROFILE_NOT_VERIFIED' ? t('wallet.participate.stepProfileBad') : t('wallet.participate.stepProfile')}</span>
                  </>
                )}
              </li>
              <li>
                <div className="mb-2 font-medium">{t('wallet.participate.stepRules')}</div>
                {[
                  { type: 'DEPOSIT_TERMS', v: terms, set: setTerms, label: t('wallet.participate.acceptDepositTerms') },
                  { type: 'PUBLIC_OFFER', v: offer, set: setOffer, label: t('wallet.participate.acceptPublicOffer') },
                ].map((c) => (
                  <label key={c.type} className="mb-2 flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={c.v || !!p}
                      disabled={!!p}
                      onChange={(e) => c.set(e.target.checked)}
                      data-testid={`accept-${c.type}`}
                    />
                    <span>
                      {c.label}{' '}
                      <Link to={`/rules/${c.type}`} target="_blank" className="text-brand-700 underline">
                        {t('wallet.participate.readDoc')}
                      </Link>
                    </span>
                  </label>
                ))}
              </li>
              <li>
                <div className="font-medium">{t('wallet.participate.depositTitle')}</div>
                <Money tiyn={s.depositTiyn} className="text-2xl font-bold" />
                {fixedAdvance ? (
                  // Stage 16 (docs/09 §3.1): a fixed amount, not a share of the price.
                  <>
                    <p className="mt-1 text-slate-600" data-testid="participate-advance-counted">
                      {t('pt.advance.counted')}
                    </p>
                    <p className="text-slate-600">{t('pt.advance.refundTerms')}</p>
                  </>
                ) : (
                  <>
                    <p className="mt-1 text-slate-600">{t(manual ? 'pt.advance.percentHintBalance' : 'wallet.participate.depositHint')}</p>
                    {s.dutch && (
                      <p className="text-slate-600" data-testid="participate-deposit-note">
                        {t('dutch.depositNote', { amount: formatTenge(BigInt(s.startPriceTenge)) })}
                      </p>
                    )}
                    <p className="text-slate-600">{t('wallet.participate.winnerHint')}</p>
                  </>
                )}
              </li>
            </ol>
            {payStatus === 'FAILED' && (
              <div className="mt-3">
                <Alert tone="red">
                  <span data-testid="pay-failed">{t('wallet.participate.failed')}</span>
                </Alert>
              </div>
            )}
            {payStatus === 'PENDING' && !transfer && (
              <div className="mt-3">
                <Alert tone="yellow">
                  <span data-testid="pay-pending">{t('wallet.participate.pendingNote')}</span>
                </Alert>
              </div>
            )}
            {openTransfer && (
              <div className="mt-3">
                <Alert tone={openTransfer.status === 'ON_REVIEW' ? 'blue' : 'yellow'} title={t(`pay.status.${openTransfer.status}`)}>
                  <span data-testid="participate-transfer">
                    {openTransfer.status === 'ON_REVIEW'
                      ? t('pay.participate.onReview')
                      : t('pay.statusHint.AWAITING_RECEIPT', { when: formatAlmaty(openTransfer.receiptDeadlineAt) })}
                  </span>
                </Alert>
              </div>
            )}
            {err && (
              <div className="mt-3">
                <Alert tone="red">{err}</Alert>
              </div>
            )}
            {!manual ? (
              <Button className="mt-4 w-full sm:w-auto" loading={busy} disabled={!canPay || (!p && !(terms && offer))} onClick={() => void pay()} data-testid="pay-deposit">
                {payStatus === 'PENDING' ? t('wallet.participate.continuePay') : payStatus === 'FAILED' ? t('wallet.participate.payAgain') : t('wallet.participate.pay')}
              </Button>
            ) : openTransfer && s.payment ? (
              <Button className="mt-4 w-full sm:w-auto" onClick={() => navigate(`/pay/${s.payment!.id}`)} data-testid="pay-open-transfer">
                {t('pay.participate.openTransfer')}
              </Button>
            ) : (
              <Button className="mt-4 w-full sm:w-auto" disabled={!canPay || (!p && !(terms && offer))} onClick={() => setDialog(true)} data-testid="pay-deposit">
                {payStatus === 'FAILED' ? t('wallet.participate.payAgain') : t('wallet.participate.pay')}
              </Button>
            )}
          </Card>
        </>
      )}
      {dialog && (
        <ManualPayDialog
          title={t('pay.kind.DEPOSIT')}
          amountTiyn={s.depositTiyn}
          availableTiyn={s.availableTiyn}
          balanceBlocked={kycAdmit ? null : t('kyc.notice.required')}
          transfer={
            p
              ? {
                  codeUrl: null,
                  start: async () => (await api.post<{ paymentId: string }>(`/participations/${p.id}/deposit`, {}, newIdempotencyKey())).paymentId,
                }
              : {
                  codeUrl: `/auctions/${auctionId}/participation/code`,
                  start: async (code) => {
                    const part = await api.post<{ id: string }>(`/auctions/${auctionId}/participation?lang=${currentLang()}`, { ...applyBody, code });
                    refresh();
                    return (await api.post<{ paymentId: string }>(`/participations/${part.id}/deposit`, {}, newIdempotencyKey())).paymentId;
                  },
                }
          }
          balance={
            p
              ? {
                  codeUrl: `/participations/${p.id}/deposit/from-balance/code`,
                  pay: async (code) => {
                    await api.post(`/participations/${p.id}/deposit/from-balance?lang=${currentLang()}`, { code }, newIdempotencyKey());
                  },
                }
              : {
                  codeUrl: `/auctions/${auctionId}/participation/code`,
                  codeBody: { payFrom: 'BALANCE' },
                  pay: async (code) => {
                    await api.post(`/auctions/${auctionId}/participation?lang=${currentLang()}`, { ...applyBody, code, payFrom: 'BALANCE' });
                  },
                }
          }
          onClose={() => {
            setDialog(false);
            refresh();
          }}
          onDone={() => {
            setDialog(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}
