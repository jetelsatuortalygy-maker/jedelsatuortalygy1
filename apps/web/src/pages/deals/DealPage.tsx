import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, Card, CodeInput, Field, Modal, Money, PageTitle, Spinner, currentLang, formatDateTime, newIdempotencyKey, useErrorText } from '@jso/ui';
import { api } from '../../lib/api';
import type { DealView } from '../../lib/types';
import { Countdown } from '../lots/parts';
import { formalizationKind } from '@jso/shared';
import { dealStatusKey, dealTone } from './DealsPage';
import { DisputeCard } from './DisputeCard';
import { NotaryCard, SettlementCard } from './Settlement';

const fmtTenge = (n: number) => `${new Intl.NumberFormat('ru-RU').format(n)} ₸`;
const fmtTiyn = (n: number) => fmtTenge(Math.round(n / 100));

function Row({ label, children, testid }: { label: string; children: React.ReactNode; testid?: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-100 py-2 text-sm last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-900" data-testid={testid}>
        {children}
      </span>
    </div>
  );
}

/** Refusal (seller before answering, buyer after the agreement): a warning, then an SMS code bound to this deal. */
function RefuseDialog({ deal, open, onClose, onDone }: { deal: DealView; open: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const seller = deal.role === 'SELLER';
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title={t(seller ? 'deal.page.refuseTitle' : 'deal.page.buyerRefuseTitle')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <Alert tone="red">
          {t(seller ? 'deal.page.refuseWarning' : 'deal.page.buyerRefuseWarning')}
          {seller && (deal.money.listingFeeTiyn ?? 0) > 0 && <div className="mt-1 font-medium">{t('fee.deal.refuseKept', { amount: fmtTiyn(deal.money.listingFeeTiyn ?? 0) })}</div>}
        </Alert>
        {!sent ? (
          <Button
            variant="danger"
            loading={busy}
            data-testid="refuse-send-code"
            onClick={() =>
              void run(async () => {
                await api.post(`/deals/${deal.id}/refuse/code`, { role: deal.role });
                setSent(true);
              })
            }
          >
            {t('deal.page.sendCode')}
          </Button>
        ) : (
          <>
            <p className="text-sm text-slate-600">{t('deal.page.codeSent')}</p>
            <Field label={t('deal.page.code')}>
              <CodeInput value={code} onValue={setCode} autoFocus data-testid="refuse-code" />
            </Field>
            <Button
              variant="danger"
              loading={busy}
              disabled={code.length < 4}
              data-testid="refuse-confirm"
              onClick={() =>
                void run(async () => {
                  await api.post(`/deals/${deal.id}/${seller ? 'refuse' : 'buyer-refuse'}`, { code }, key);
                  onDone();
                })
              }
            >
              {t('deal.page.refuseConfirm')}
            </Button>
          </>
        )}
        {err && <Alert tone="red">{err}</Alert>}
        <div>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('deal.page.cancel')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** One deal for the seller or the buyer: the answer, the notary step, both confirmations and the result (docs/01 §5). */
export function DealPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const errText = useErrorText();
  const q = useQuery({ queryKey: ['deal', id, i18n.language], queryFn: () => api.get<DealView>(`/deals/${id}?lang=${currentLang()}`), refetchInterval: 4000 });
  const [agreeOpen, setAgreeOpen] = useState(false);
  const [refuseOpen, setRefuseOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const d = q.data;
  if (q.isError) return <Alert tone="red">{errText(q.error)}</Alert>;
  if (!d) return <Spinner />;

  const seller = d.role === 'SELLER';
  const kind = formalizationKind(d.category);
  const awaiting = d.status === 'AWAITING_SELLER' || d.status === 'SELLER_SILENT';
  const reload = async () => {
    await qc.invalidateQueries({ queryKey: ['deal', id] });
    await qc.invalidateQueries({ queryKey: ['my-deals'] });
    await qc.invalidateQueries({ queryKey: ['me'] });
  };
  const act = async (path: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/deals/${d.id}/${path}`, {}, newIdempotencyKey());
      setAgreeOpen(false);
      await reload();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const m = d.money;
  const mineConfirmed = seller ? d.sellerConfirmed : d.buyerConfirmed;
  const otherConfirmed = seller ? d.buyerConfirmed : d.sellerConfirmed;

  let result: { tone: 'green' | 'red' | 'yellow'; text: string } | null = null;
  if (d.status === 'COMPLETED') result = { tone: 'green', text: t(seller ? 'deal.page.completedSeller' : 'deal.page.completedBuyer') };
  else if (d.status === 'SELLER_REFUSED') result = { tone: 'red', text: t(seller ? 'deal.page.sellerRefusedSelf' : 'deal.page.sellerRefused') };
  else if (d.status === 'SELLER_BANNED_SILENCE') result = { tone: 'red', text: seller ? t('deal.status.SELLER_BANNED_SILENCE') : t('deal.page.sellerBanned') };
  else if (d.status === 'BUYER_DEFAULTED')
    result = seller
      ? { tone: 'yellow', text: t('deal.page.buyerDefaultedSeller', { amount: fmtTiyn(d.penalty?.toSellerTiyn ?? 0) }) }
      : { tone: 'red', text: t('deal.page.buyerDefaultedBuyer', { amount: fmtTiyn(d.penalty?.amountTiyn ?? 0) }) };

  return (
    <div className="space-y-4">
      <PageTitle
        actions={
          <Badge tone={dealTone(d.status)}>
            <span data-testid="deal-status" data-status={d.status}>
              {t(dealStatusKey(d.status, d.category))}
            </span>
          </Badge>
        }
      >
        {t('deal.page.title')}: {d.lotTitle}
      </PageTitle>
      <div className="flex flex-wrap gap-4 text-sm">
        <Link to="/cabinet/deals" className="text-brand-700">
          ← {t('deal.page.back')}
        </Link>
        <Link to={`/lots/${d.lotId}`} className="text-brand-700">
          {t('deal.page.toLot')}
        </Link>
      </div>
      {(d.sellerBank || (d.saleBasis && d.saleBasis !== 'OWNER')) && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-2" data-testid="deal-bank">
          {d.sellerBank && (
            <span>
              {t('bank.deal.sellerBank')}: <span className="font-medium text-ink">{d.sellerBank}</span>
            </span>
          )}
          {d.saleBasis && d.saleBasis !== 'OWNER' && (
            <span>
              {t('bank.deal.basis')}: <span className="font-medium text-ink">{t(`bank.basis.${d.saleBasis}.title`)}</span>
            </span>
          )}
        </p>
      )}

      {seller && d.status === 'SELLER_SILENT' && (
        <div data-testid="deal-frozen-banner">
          <Alert tone="red">{t('deal.page.frozenBanner', { until: formatDateTime(d.sellerBanAt) })}</Alert>
        </div>
      )}
      {result && (
        <div data-testid="deal-result">
          <Alert tone={result.tone}>
            {result.text}
            {d.status === 'BUYER_DEFAULTED' && !seller && (d.penalty?.refundTiyn ?? 0) > 0 && (
              <div className="mt-1">{t('deal.page.penaltyRefund', { amount: fmtTiyn(d.penalty?.refundTiyn ?? 0) })}</div>
            )}
            {(d.status === 'SELLER_REFUSED' || d.status === 'SELLER_BANNED_SILENCE') && !seller && (m.compensationTiyn ?? 0) > 0 && (
              <div className="mt-1" data-testid="deal-compensation">
                {t('fee.deal.compensation', { amount: fmtTiyn(m.compensationTiyn ?? 0) })}{' '}
                <Link to="/cabinet/wallet" className="font-medium underline">
                  {t('fee.deal.toWallet')}
                </Link>
              </div>
            )}
            {(d.status === 'SELLER_REFUSED' || d.status === 'SELLER_BANNED_SILENCE') && seller && (m.listingFeeForfeitedTiyn ?? 0) > 0 && (
              <div className="mt-1">{t('fee.deal.keptSelf', { amount: fmtTiyn(m.listingFeeForfeitedTiyn ?? 0) })}</div>
            )}
            {d.status === 'BUYER_DEFAULTED' && seller && d.nextOffer?.status === 'SENT' && (
              <div className="mt-1">{t('deal.page.nextOfferSent', { until: formatDateTime(d.nextOffer.expiresAt) })}</div>
            )}
            {(d.status === 'COMPLETED' || d.status === 'BUYER_DEFAULTED') && seller && (
              <div className="mt-1">
                <Link to="/cabinet/wallet" className="font-medium underline">
                  {t('deal.page.toWallet')}
                </Link>
              </div>
            )}
          </Alert>
        </div>
      )}
      {d.status === 'BUYER_DEFAULT_REVIEW' && (
        <div data-testid="deal-review">
          <Alert tone="yellow">{t('deal.page.review')}</Alert>
        </div>
      )}
      {err && <Alert tone="red">{err}</Alert>}

      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <Row label={t('deal.page.price')} testid="deal-price">
            <Money tenge={d.priceTenge} />
          </Row>
          {m.depositTiyn !== null && (
            <Row label={t('deal.page.deposit')}>
              <Money tiyn={m.depositTiyn} />
            </Row>
          )}
          {!seller && m.remainderTiyn !== null && !d.closed && (
            <Row label={t('deal.page.remainder')} testid="deal-remainder">
              <Money tiyn={m.remainderTiyn} />
            </Row>
          )}
          {seller && (
            <>
              <Row label={t('deal.page.fee', { percent: m.feeBp / 100 })} testid="deal-fee">
                <Money tiyn={m.feeTiyn} />
              </Row>
              {(m.listingFeeTiyn ?? 0) > 0 && !d.closed && (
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
                    <Row label={t('fee.deal.listingReturned')}>
                      <Money tiyn={m.listingReturnedTiyn ?? 0} />
                    </Row>
                  )}
                </>
              )}
              {d.status === 'COMPLETED' && (m.listingFeeTiyn ?? 0) > 0 && m.sellerNetTiyn !== null && (
                <p className="py-2 text-sm text-ink-2" data-testid="deal-fee-breakdown">
                  {t('fee.deal.breakdown', {
                    pct: m.feeBp / 100,
                    fee: fmtTiyn(m.feeTiyn),
                    fromListing: fmtTiyn(m.feeFromListingTiyn ?? 0),
                    fromDeposit: fmtTiyn(m.feeFromDepositTiyn ?? 0),
                    net: fmtTiyn(m.sellerNetTiyn),
                  })}
                </p>
              )}
              {m.sellerNetTiyn !== null && d.status !== 'BUYER_DEFAULTED' && (
                <Row label={t('deal.page.sellerNet')} testid="deal-money-net">
                  <Money tiyn={m.sellerNetTiyn} />
                </Row>
              )}
              {(m.feeDebtTiyn ?? 0) > 0 && (
                <>
                  <Row label={t('deal.page.feeDebt')} testid="deal-fee-debt">
                    {m.feeDebtPaid ? t('deal.page.feeDebtPaid') : <Money tiyn={m.feeDebtTiyn ?? 0} />}
                  </Row>
                  {!m.feeDebtPaid && <p className="mt-1 text-xs text-slate-500">{t('deal.page.feeDebtHint')}</p>}
                </>
              )}
            </>
          )}
          {awaiting && (
            <Row label={t(d.status === 'SELLER_SILENT' ? 'deal.page.banLeft' : 'deal.page.answerLeft')}>
              <Countdown to={d.status === 'SELLER_SILENT' ? d.sellerBanAt : d.sellerDeadlineAt} className="font-semibold" />
            </Row>
          )}
          {d.status === 'NOTARY_PENDING' && d.notaryDeadlineAt && (
            <Row label={t(`deal.step.left.${kind}`)}>
              <Countdown to={d.notaryDeadlineAt} className="font-semibold" />
            </Row>
          )}
        </Card>

        {/* Stage 16 (docs/09 §3.4): the seller sees what is paid out or still owed at the notary. */}
        {seller && m.settlement && !d.closed && <SettlementCard settlement={m.settlement} feeBp={m.feeBp} notaryDays={d.notaryDays} />}
        {/* Stage 16 (docs/09 §3.6): the default notary and the term until the administrator sets the meeting. */}
        {!d.meeting && !d.closed && (awaiting || d.status === 'NOTARY_PENDING') && d.notaryDays !== undefined && (
          <NotaryCard notary={d.defaultNotary} days={d.notaryDays} />
        )}

        {awaiting && seller && (
          <Card>
            <div data-testid="deal-answer">
              <p className="font-semibold">{t('deal.page.sellerQuestion', { price: fmtTenge(d.priceTenge) })}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button onClick={() => setAgreeOpen(true)} data-testid="deal-agree">
                  {t('deal.page.agree')}
                </Button>
                <Button variant="danger" onClick={() => setRefuseOpen(true)} data-testid="deal-refuse">
                  {t('deal.page.refuse')}
                </Button>
              </div>
              <p className="mt-3 text-xs text-slate-500">
                {t('deal.page.refuseWarning')}
                {(m.listingFeeTiyn ?? 0) > 0 && <> {t('fee.deal.refuseKept', { amount: fmtTiyn(m.listingFeeTiyn ?? 0) })}</>}
              </p>
            </div>
          </Card>
        )}
        {awaiting && !seller && (
          <Card>
            <p className="text-sm text-slate-700" data-testid="deal-waiting">
              {d.status === 'SELLER_SILENT' ? t('deal.page.waitingSellerSilent', { until: formatDateTime(d.sellerBanAt) }) : t('deal.page.waitingSeller')}
            </p>
            <p className="mt-2 text-xs text-slate-500">{t('deal.page.contactsHidden')}</p>
          </Card>
        )}

        {d.counterparty && (
          <Card>
            <div data-testid="deal-contacts">
              <h2 className="mb-1 font-semibold">{t('deal.page.contactsTitle')}</h2>
              <Row label={t('deal.page.contactName')}>{d.counterparty.fullName}</Row>
              {d.counterparty.company && <Row label={t('deal.page.contactCompany')}>{d.counterparty.company}</Row>}
              <Row label={t('deal.page.contactPhone')} testid="contact-phone">
                {d.counterparty.phone ? <a href={`tel:${d.counterparty.phone}`}>{d.counterparty.phone}</a> : '—'}
              </Row>
            </div>
          </Card>
        )}

        {(d.status === 'NOTARY_PENDING' || d.status === 'COMPLETION_PENDING' || d.status === 'BUYER_DEFAULT_REVIEW') && (
          <Card>
            <div data-testid="deal-meeting">
              <h2 className="mb-1 font-semibold">{t(`deal.step.meeting.${kind}`)}</h2>
              {d.meeting ? (
                <>
                  <Row label={t('deal.page.meetingAt')}>{formatDateTime(d.meeting.at)}</Row>
                  <Row label={t(`deal.step.place.${kind}`)}>{d.meeting.notary}</Row>
                  <Row label={t('deal.page.meetingAddress')}>{d.meeting.address}</Row>
                  {d.meeting.note && <Row label={t('deal.page.meetingNote')}>{d.meeting.note}</Row>}
                </>
              ) : (
                <p className="text-sm text-slate-600">{t('deal.page.meetingNone')}</p>
              )}
              <p className="mt-2 text-xs text-slate-500">{t(`deal.step.hint.${kind}`)}</p>
              {!seller && d.status === 'NOTARY_PENDING' && (
                <div className="mt-3">
                  <Button variant="secondary" size="sm" onClick={() => setRefuseOpen(true)} data-testid="deal-buyer-refuse">
                    {t('deal.page.buyerRefuse')}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        )}

        {d.status === 'COMPLETION_PENDING' && (
          <Card>
            <div data-testid="deal-confirm-card">
              <h2 className="mb-1 font-semibold">{t('deal.page.confirmTitle')}</h2>
              {mineConfirmed ? (
                <p className="text-sm text-green-700" data-testid="deal-confirmed">
                  ✓ {t('deal.page.confirmedYou')}
                </p>
              ) : (
                <>
                  <p className="text-sm text-slate-700">{t('deal.page.confirmText')}</p>
                  <div className="mt-3">
                    <Button loading={busy} onClick={() => void act('confirm')} data-testid="deal-confirm">
                      {t('deal.page.confirmButton')}
                    </Button>
                  </div>
                </>
              )}
              <p className="mt-2 text-sm text-slate-600">
                {mineConfirmed && otherConfirmed
                  ? t('deal.page.waitingAdmin')
                  : t(seller ? (otherConfirmed ? 'deal.page.confirmedBuyer' : 'deal.page.notConfirmedBuyer') : otherConfirmed ? 'deal.page.confirmedSeller' : 'deal.page.notConfirmedSeller')}
              </p>
            </div>
          </Card>
        )}
      </div>

      <DisputeCard dealId={d.id} myRole={d.role} />

      <Modal open={agreeOpen} title={t('deal.page.agreeConfirmTitle')} onClose={() => !busy && setAgreeOpen(false)}>
        <div className="space-y-3">
          <p className="text-sm text-slate-700">{t('deal.page.agreeConfirmText', { price: fmtTenge(d.priceTenge) })}</p>
          {err && <Alert tone="red">{err}</Alert>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setAgreeOpen(false)}>
              {t('deal.page.cancel')}
            </Button>
            <Button loading={busy} onClick={() => void act('agree')} data-testid="deal-agree-confirm">
              {t('deal.page.agreeConfirmYes')}
            </Button>
          </div>
        </div>
      </Modal>
      {refuseOpen && (
        <RefuseDialog
          deal={d}
          open
          onClose={() => setRefuseOpen(false)}
          onDone={() => {
            setRefuseOpen(false);
            void reload();
          }}
        />
      )}
    </div>
  );
}
