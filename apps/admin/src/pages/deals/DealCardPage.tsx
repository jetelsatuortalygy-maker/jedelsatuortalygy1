import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, Field, Input, Modal, Money, PageTitle, Spinner, Textarea, currentLang, formatDateTime, newIdempotencyKey, useErrorText, useMeta } from '@jso/ui';
import { almatyInputToDate, dateToAlmatyInput, formatTiyn } from '@jso/shared';
import { api } from '../../lib/api';
import { useAdminMe } from '../../lib/auth';
import { useReasonDialog } from '../../lib/useReason';
import { formalizationKind } from '@jso/shared';
import { dealStatusKey, dealTone, type AdminDeal } from './types';

function Row({ label, children, testid }: { label: string; children: React.ReactNode; testid?: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-100 py-1.5 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-900" data-testid={testid}>
        {children}
      </span>
    </div>
  );
}

function MeetingForm({ deal, onSaved }: { deal: AdminDeal; onSaved: () => Promise<void> }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [at, setAt] = useState(deal.meeting ? dateToAlmatyInput(deal.meeting.at) : '');
  // Stage 16 (docs/09 §3.6): the default notary from the settings fills the form; another one may be named.
  const [notary, setNotary] = useState(deal.meeting?.notary ?? deal.defaultNotary?.name ?? '');
  const [address, setAddress] = useState(deal.meeting?.address ?? deal.defaultNotary?.address ?? '');
  const [note, setNote] = useState(deal.meeting?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const when = almatyInputToDate(at);
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{t('deal.admin.meetingSet')}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('deal.page.meetingAt')}>
          <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} data-testid="meeting-at" />
        </Field>
        <Field label={t(`deal.step.place.${formalizationKind(deal.category)}`)}>
          <Input value={notary} onChange={(e) => setNotary(e.target.value)} data-testid="meeting-notary" />
        </Field>
        <Field label={t('deal.page.meetingAddress')}>
          <Input value={address} onChange={(e) => setAddress(e.target.value)} data-testid="meeting-address" />
        </Field>
        <Field label={t('deal.page.meetingNote')}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} data-testid="meeting-note" />
        </Field>
      </div>
      {msg && (
        <div className="mt-2">
          <Alert tone={msg.tone}>{msg.text}</Alert>
        </div>
      )}
      <div className="mt-3">
        <Button
          loading={busy}
          disabled={!when || notary.trim().length < 2 || address.trim().length < 3}
          data-testid="meeting-save"
          onClick={async () => {
            setBusy(true);
            setMsg(null);
            try {
              await api.post(`/admin/deals/${deal.id}/meeting`, { at: when!.toISOString(), notary, address, ...(note.trim() ? { note } : {}) });
              setMsg({ tone: 'green', text: t('admin.common.saved') });
              await onSaved();
            } catch (e) {
              setMsg({ tone: 'red', text: errText(e) });
            } finally {
              setBusy(false);
            }
          }}
        >
          {t('deal.admin.meetingSave')}
        </Button>
      </div>
    </Card>
  );
}

/** Asks the second administrator to declare the buyer's default: 100% by default, 50% at discretion, optional ban term. */
function DefaultDialog({ deal, onClose, onDone }: { deal: AdminDeal; onClose: () => void; onDone: () => Promise<void> }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [percent, setPercent] = useState<100 | 50>(100);
  const [reason, setReason] = useState('');
  const [banUntil, setBanUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  const until = banUntil ? almatyInputToDate(banUntil) : null;
  return (
    <Modal open title={t('deal.admin.defaultTitle')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        {([100, 50] as const).map((p) => (
          <label key={p} className="flex items-center gap-2 text-sm">
            <input type="radio" name="percent" checked={percent === p} onChange={() => setPercent(p)} data-testid={`default-percent-${p}`} />
            {t(p === 100 ? 'deal.admin.percent100' : 'deal.admin.percent50')}
          </label>
        ))}
        <Field label={t('deal.admin.reason')}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="default-reason" />
        </Field>
        <Field label={t('deal.admin.banUntil')}>
          <Input type="datetime-local" value={banUntil} onChange={(e) => setBanUntil(e.target.value)} data-testid="default-ban-until" />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={reason.trim().length < 3 || (!!banUntil && !until)}
            data-testid="default-send"
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await api.post(`/admin/deals/${deal.id}/default`, { percent, reason: reason.trim(), ...(until ? { banUntil: until.toISOString() } : {}) }, key);
                await onDone();
                onClose();
              } catch (e) {
                setErr(errText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('deal.admin.defaultSend')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function ExtendDialog({ deal, onClose, onDone }: { deal: AdminDeal; onClose: () => void; onDone: () => Promise<void> }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  const when = almatyInputToDate(until);
  return (
    <Modal open title={t('deal.admin.extend')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <Field label={t('deal.admin.extendUntil')}>
          <Input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} data-testid="extend-until" />
        </Field>
        <Field label={t('deal.admin.reason')}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="extend-reason" />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            loading={busy}
            disabled={!when || reason.trim().length < 3}
            data-testid="extend-confirm"
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await api.post(`/admin/deals/${deal.id}/extend`, { until: when!.toISOString(), reason: reason.trim() }, key);
                await onDone();
                onClose();
              } catch (e) {
                setErr(errText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('common.confirm')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** Admin card of one deal: both sides, money, the step that is due now, decisions of two admins and the history. */
export function DealCardPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const reasonDlg = useReasonDialog();
  const me = useAdminMe().data;
  const demo = useMeta(api).data?.mode === 'demo';
  const q = useQuery({ queryKey: ['admin', 'deal', id, i18n.language], queryFn: () => api.get<AdminDeal>(`/admin/deals/${id}?lang=${currentLang()}`), refetchInterval: 4000 });
  const [dialog, setDialog] = useState<'default' | 'extend' | null>(null);
  const [checks, setChecks] = useState({ payment: false, documents: false });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const d = q.data;
  if (q.isError) return <Alert tone="red">{errText(q.error)}</Alert>;
  if (!d) return <Spinner />;

  const reload = async () => {
    await qc.invalidateQueries({ queryKey: ['admin', 'deal', id] });
    await qc.invalidateQueries({ queryKey: ['admin', 'deals'] });
  };
  const run = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    setErr(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const pending = d.approvals.find((a) => a.status === 'PENDING');
  const own = !!pending && pending.requestedBy === me?.id;
  const m = d.money;
  const skippable = ['AWAITING_SELLER', 'SELLER_SILENT', 'NOTARY_PENDING'].includes(d.status) || d.offer?.status === 'SENT';
  const bothConfirmed = d.sellerConfirmed && d.buyerConfirmed;

  return (
    <div className="space-y-4">
      <Link to="/deals" className="text-sm text-brand-700">
        ← {t('deal.admin.back')}
      </Link>
      <PageTitle
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={dealTone[d.status]}>
              <span data-testid="deal-status" data-status={d.status}>
                {t(dealStatusKey(d.status, d.category))}
              </span>
            </Badge>
            {demo && skippable && (
              <Button size="sm" variant="secondary" loading={busy === 'skip'} data-testid="demo-skip" onClick={() => void run('skip', () => api.post(`/admin/demo/deals/${d.id}/skip`, {}))}>
                {t('deal.admin.demoSkip')}
              </Button>
            )}
          </div>
        }
      >
        {t('deal.admin.cardTitle')}: {d.lotTitle}
      </PageTitle>
      {(d.sellerBank || (d.saleBasis && d.saleBasis !== 'OWNER')) && (
        <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="deal-bank">
          {d.sellerBank && (
            <Badge tone="blue" icon="landmark">
              {t('bank.admin.sellerBank', { name: d.sellerBank })}
            </Badge>
          )}
          {d.saleBasis && d.saleBasis !== 'OWNER' && <span className="text-slate-600">{t('bank.deal.basis')}: {t(`bank.basis.${d.saleBasis}.title`)}</span>}
        </p>
      )}
      {err && <Alert tone="red">{err}</Alert>}
      {d.tasks.length > 0 && (
        <div data-testid="deal-card-tasks">
          <Alert tone="yellow">
            {d.tasks.map((x) => (
              <div key={x}>{t(`deal.admin.task.${x}`, x)}</div>
            ))}
            {d.reviewReason && <div className="mt-1 text-xs">{d.reviewReason}</div>}
          </Alert>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3 [&>*]:min-w-0">
        <Card>
          <h2 className="mb-1 font-semibold">{t('deal.admin.seller')}</h2>
          <Row label={t('deal.page.contactName')}>
            {d.seller.userId ? (
              <Link to={`/users/${d.seller.userId}`} className="text-brand-700">
                {d.seller.fullName}
              </Link>
            ) : (
              '—'
            )}
          </Row>
          {d.seller.company && <Row label={t('deal.admin.company')}>{d.seller.company}</Row>}
          <Row label={t('deal.admin.phone')}>{d.seller.phone ?? '—'}</Row>
          <Row label="ИИН">{d.seller.maskedIin ?? '—'}</Row>
          <Row label={t('deal.page.confirmTitle')}>{d.sellerConfirmed ? '✓' : '—'}</Row>
        </Card>
        <Card>
          <h2 className="mb-1 font-semibold">{t('deal.admin.buyer')}</h2>
          <Row label={t('deal.page.contactName')}>
            {d.buyer.userId ? (
              <Link to={`/users/${d.buyer.userId}`} className="text-brand-700">
                {d.buyer.fullName}
              </Link>
            ) : (
              '—'
            )}
          </Row>
          <Row label={t('deal.admin.phone')}>{d.buyer.phone ?? '—'}</Row>
          <Row label="ИИН">{d.buyer.maskedIin ?? '—'}</Row>
          <Row label={t('deal.page.confirmTitle')}>{d.buyerConfirmed ? '✓' : '—'}</Row>
        </Card>
        <Card>
          <h2 className="mb-1 font-semibold">{t('deal.admin.money')}</h2>
          <Row label={t('deal.page.price')} testid="deal-price">
            <Money tenge={d.priceTenge} />
          </Row>
          {m.depositTiyn !== null && (
            <Row label={t('deal.page.deposit')}>
              <Money tiyn={m.depositTiyn} />
            </Row>
          )}
          {m.remainderTiyn !== null && (
            <Row label={t('deal.page.remainder')}>
              <Money tiyn={m.remainderTiyn} />
            </Row>
          )}
          <Row label={t('deal.page.fee', { percent: m.feeBp / 100 })} testid="deal-fee">
            <Money tiyn={m.feeTiyn} />
          </Row>
          {(m.listingFeeTiyn ?? 0) > 0 && (
            <>
              <Row label={t('fee.deal.fromListing')} testid="deal-fee-from-listing">
                <Money tiyn={m.feeFromListingTiyn ?? 0} />
              </Row>
              {m.feeFromDepositTiyn !== null && (
                <Row label={t('fee.deal.fromDeposit')} testid="deal-fee-from-deposit">
                  <Money tiyn={m.feeFromDepositTiyn} />
                </Row>
              )}
              {(m.listingReturnedTiyn ?? 0) > 0 && (
                <Row label={t('fee.admin.listingReturned')}>
                  <Money tiyn={m.listingReturnedTiyn ?? 0} />
                </Row>
              )}
            </>
          )}
          {(m.listingFeeForfeitedTiyn ?? 0) > 0 && (
            <div className="my-2 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn" data-testid="deal-fee-kept">
              {t('fee.admin.dealKept', {
                amount: formatTiyn(BigInt(m.listingFeeForfeitedTiyn ?? 0)),
                buyer: formatTiyn(BigInt(m.compensationTiyn ?? 0)),
                platform: formatTiyn(BigInt((m.listingFeeForfeitedTiyn ?? 0) - (m.compensationTiyn ?? 0))),
              })}
            </div>
          )}
          {m.sellerNetTiyn !== null && (!d.closed || d.status === 'COMPLETED') && (
            <Row label={t('deal.admin.toSeller')} testid="deal-net">
              <Money tiyn={m.sellerNetTiyn} />
            </Row>
          )}
          {(m.feeDebtTiyn ?? 0) > 0 && (
            <Row label={t('deal.page.feeDebt')} testid="deal-fee-debt">
              {m.feeDebtPaid ? t('deal.page.feeDebtPaid') : <Money tiyn={m.feeDebtTiyn ?? 0} />}
            </Row>
          )}
          {m.settlement && !d.closed && (
            // Stage 16 (docs/09 §3.4): the same block the seller sees.
            <div className="my-2 rounded-lg bg-paper px-3 py-2" data-testid="deal-settlement">
              <div className="text-sm font-medium text-ink">{t('pt.settle.title')}</div>
              <div className="text-xs text-ink-3">{t('pt.settle.formula')}</div>
              <Row label={t('pt.settle.listing')}>
                <Money tiyn={m.settlement.listingTiyn} />
              </Row>
              <Row label={t('pt.settle.advance')}>
                <Money tiyn={m.settlement.advanceTiyn} />
              </Row>
              <Row label={t('pt.settle.fee')}>
                − <Money tiyn={m.settlement.feeTiyn} />
              </Row>
              {m.settlement.debtTiyn > 0 ? (
                <Row label={t('pt.settle.debt')} testid="deal-settlement-debt">
                  <Money tiyn={m.settlement.debtTiyn} />
                </Row>
              ) : (
                <Row label={t('pt.settle.toSeller')} testid="deal-settlement-to-seller">
                  <Money tiyn={m.settlement.toSellerTiyn} />
                </Row>
              )}
              {d.notaryDays !== undefined && <div className="pt-1 text-xs text-ink-3">{t('pt.settle.term', { days: d.notaryDays })}</div>}
            </div>
          )}
          {d.status === 'AWAITING_SELLER' && <Row label={t('deal.admin.deadline')}>{formatDateTime(d.sellerDeadlineAt)}</Row>}
          {d.status === 'SELLER_SILENT' && <Row label={t('deal.admin.deadline')}>{formatDateTime(d.sellerBanAt)}</Row>}
          {d.status === 'NOTARY_PENDING' && <Row label={t('deal.admin.deadline')}>{formatDateTime(d.notaryDeadlineAt)}</Row>}
          <div className="mt-2">
            <Link to={`/lots/${d.lotId}`} className="text-sm text-brand-700">
              {t('deal.admin.openLot')}
            </Link>
          </div>
        </Card>
      </div>

      {d.status === 'NOTARY_PENDING' && (
        <>
          <MeetingForm deal={d} onSaved={reload} />
          <Card>
            <Button loading={busy === 'signed'} data-testid="deal-signed" onClick={() => void run('signed', () => api.post(`/admin/deals/${d.id}/signed`, {}, newIdempotencyKey()))}>
              {t('deal.admin.signed')}
            </Button>
          </Card>
        </>
      )}

      {d.status === 'BUYER_DEFAULT_REVIEW' && (
        <Card>
          <div data-testid="review-actions">
            {pending ? (
              <div data-testid="approval-pending">
                <div className="font-semibold">{t('deal.admin.approvalPending')}</div>
                <div className="mt-1 text-sm text-slate-700">
                  {t(pending.payload.percent === 50 ? 'deal.admin.percent50' : 'deal.admin.percent100')} · {t('deal.admin.approvalBy', { name: pending.requestedByName })}
                </div>
                <div className="text-sm text-slate-600">
                  {t('deal.admin.reason')}: {pending.reason}
                </div>
                <div className="text-sm text-slate-600">
                  {t('deal.admin.banUntil')}: {pending.payload.banUntil ? formatDateTime(pending.payload.banUntil) : '∞'}
                </div>
                {own ? (
                  <div className="mt-2" data-testid="approval-own">
                    <Alert tone="yellow">{t('deal.admin.approvalOwn')}</Alert>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant="danger"
                      loading={busy === 'approve'}
                      data-testid="approval-approve"
                      onClick={() => void run('approve', () => api.post(`/admin/approvals/${pending.id}/decide`, { approve: true }, newIdempotencyKey()))}
                    >
                      {t('deal.admin.approve')}
                    </Button>
                    <Button
                      variant="secondary"
                      data-testid="approval-reject"
                      onClick={() => {
                        const key = newIdempotencyKey();
                        reasonDlg.ask(t('deal.admin.reject'), async (text) => {
                          await api.post(`/admin/approvals/${pending.id}/decide`, { approve: false, note: text }, key);
                          await reload();
                        });
                      }}
                    >
                      {t('deal.admin.reject')}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  data-testid="deal-happened"
                  onClick={() => {
                    const key = newIdempotencyKey();
                    reasonDlg.ask(t('deal.admin.happened'), async (text) => {
                      await api.post(`/admin/deals/${d.id}/signed`, { reason: text }, key);
                      await reload();
                    });
                  }}
                >
                  {t('deal.admin.happened')}
                </Button>
                <Button variant="secondary" onClick={() => setDialog('extend')} data-testid="deal-extend">
                  {t('deal.admin.extend')}
                </Button>
                <Button variant="danger" onClick={() => setDialog('default')} data-testid="deal-default">
                  {t('deal.admin.defaultRequest')}
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}

      {d.status === 'COMPLETION_PENDING' && (
        <Card>
          <div data-testid="final-review">
            <h2 className="mb-2 font-semibold">{t('deal.admin.finalTitle')}</h2>
            {!bothConfirmed && <p className="mb-2 text-sm text-slate-600">{t('deal.admin.waitParties')}</p>}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={checks.payment} onChange={(e) => setChecks({ ...checks, payment: e.target.checked })} data-testid="check-payment" />
              {t('deal.admin.paymentChecked')}
            </label>
            <label className="mt-1 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={checks.documents} onChange={(e) => setChecks({ ...checks, documents: e.target.checked })} data-testid="check-documents" />
              {t('deal.admin.documentsChecked')}
            </label>
            <div className="mt-2">
              <Field label={t('deal.admin.note')}>
                <Input value={note} onChange={(e) => setNote(e.target.value)} data-testid="final-note" />
              </Field>
            </div>
            <div className="mt-3">
              <Button
                loading={busy === 'complete'}
                disabled={!bothConfirmed || !checks.payment || !checks.documents}
                data-testid="deal-complete"
                onClick={() =>
                  void run('complete', () =>
                    api.post(`/admin/deals/${d.id}/complete`, { paymentChecked: true, documentsChecked: true, ...(note.trim() ? { note: note.trim() } : {}) }, newIdempotencyKey()),
                  )
                }
              >
                {t('deal.admin.complete')}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {d.status === 'COMPLETED' && (m.feeDebtTiyn ?? 0) > 0 && !m.feeDebtPaid && (
        <Card>
          <Button
            data-testid="fee-debt-paid"
            onClick={() => {
              const key = newIdempotencyKey();
              reasonDlg.ask(t('deal.admin.feeDebtPaid'), async (text) => {
                await api.post(`/admin/deals/${d.id}/fee-debt-paid`, { reason: text }, key);
                await reload();
              });
            }}
          >
            {t('deal.admin.feeDebtPaid')}
          </Button>
        </Card>
      )}

      {(d.penalty || d.offer) && (
        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          {d.penalty && (
            <Card>
              <div data-testid="deal-penalty">
                <h2 className="mb-1 font-semibold">
                  {t('deal.admin.penalty')} {d.penalty.percent}%
                </h2>
                <Row label={t('deal.admin.penalty')}>
                  <Money tiyn={d.penalty.amountTiyn} />
                </Row>
                <Row label={t('deal.admin.toSeller')} testid="penalty-seller">
                  <Money tiyn={d.penalty.toSellerTiyn} />
                </Row>
                <Row label={t('deal.admin.toPlatform')} testid="penalty-platform">
                  <Money tiyn={d.penalty.toPlatformTiyn} />
                </Row>
                <Row label={t('deal.admin.refundBuyer')} testid="penalty-refund">
                  <Money tiyn={d.penalty.refundTiyn} />
                </Row>
                <Row label={t('deal.admin.reason')}>{d.penalty.reason}</Row>
              </div>
            </Card>
          )}
          {d.offer && (
            <Card>
              <div data-testid="deal-offer" data-status={d.offer.status}>
                <h2 className="mb-1 font-semibold">{t('deal.admin.offer')}</h2>
                <Row label={t('deal.admin.buyer')}>{d.offer.userName}</Row>
                <Row label={t('deal.page.price')}>
                  <Money tenge={d.offer.priceTenge} />
                </Row>
                <Row label={t('deal.admin.offerStatus')} testid="offer-status">
                  {t(`deal.admin.offerStatuses.${d.offer.status}`)}
                </Row>
                {d.offer.status === 'SENT' && <Row label={t('deal.admin.deadline')}>{formatDateTime(d.offer.expiresAt)}</Row>}
                {d.offer.newDealId && (
                  <div className="mt-2">
                    <Link to={`/deals/${d.offer.newDealId}`} className="text-sm font-medium text-brand-700" data-testid="next-deal-link">
                      {t('deal.admin.nextDeal')}
                    </Link>
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      )}

      {d.approvals.some((a) => a.status !== 'PENDING') && (
        <Card>
          <h2 className="mb-1 font-semibold">{t('deal.admin.defaultRequest')}</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {d.approvals
              .filter((a) => a.status !== 'PENDING')
              .map((a) => (
                <li key={a.id} className="py-2" data-testid="approval-row" data-status={a.status}>
                  <Badge tone={a.status === 'APPROVED' ? 'green' : 'gray'}>{a.status === 'APPROVED' ? '✓' : '✕'}</Badge>{' '}
                  {a.payload.percent}% · {t('deal.admin.approvalBy', { name: a.requestedByName })} → {a.approvedByName} · {formatDateTime(a.decidedAt)}
                  <div className="text-slate-600">{a.reason}</div>
                  {a.decisionNote && <div className="text-slate-500">{a.decisionNote}</div>}
                </li>
              ))}
          </ul>
        </Card>
      )}

      <Card>
        <h2 className="mb-1 font-semibold">{t('deal.admin.timeline')}</h2>
        <ul className="divide-y divide-slate-100 text-sm" data-testid="deal-timeline">
          {d.timeline.map((e) => (
            <li key={e.id} className="flex flex-wrap justify-between gap-2 py-2" data-testid="timeline-row" data-action={e.action}>
              <span>
                {t(`deal.admin.action.${e.action}`, e.action)}
                {e.actor && <span className="text-slate-500"> · {e.actor}</span>}
                {e.reason && !/^[A-Z_]+$/.test(e.reason) && <span className="block text-xs text-slate-500">{e.reason}</span>}
              </span>
              <span className="text-slate-500">{formatDateTime(e.at)}</span>
            </li>
          ))}
        </ul>
      </Card>

      {dialog === 'default' && <DefaultDialog deal={d} onClose={() => setDialog(null)} onDone={reload} />}
      {dialog === 'extend' && <ExtendDialog deal={d} onClose={() => setDialog(null)} onDone={reload} />}
      {reasonDlg.dialog}
    </div>
  );
}
