import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ASSET_ICON, Alert, AssetFacts, Badge, Button, Card, Field, Icon, Input, Modal, PageTitle, Select, Textarea, formatDateTime, newIdempotencyKey, useErrorText } from '@jso/ui';
import {
  ASSET_DOCS,
  AUCTION_ADMISSION_OPEN,
  SALE_BASES,
  SALE_BASIS_DOCS,
  type SaleBasis,
  AUCTION_WITHDRAWABLE,
  LANGS,
  almatyInputToDate,
  dateToAlmatyInput,
  defaultSessionStart,
  depositFor,
  formatAlmaty,
  formatTenge,
  formatTiyn,
  publicationSchedule,
  startPrice,
  type AuctionStatus,
} from '@jso/shared';
import { api } from '../../lib/api';
import { useReasonDialog } from '../../lib/useReason';
import { feeSettled, feeTone, lotTone, type AdminListingFee, type AdminLot } from './types';
import { Admissions } from '../money/Admissions';
import { RelationsCard } from '../security/SanctionsPage';

/** Label of a field the moderator may show in the catalog: the place or an attribute of the kind. */
const visibleLabelKey = (f: string) =>
  f === 'city' ? 'lots.seller.city' : f === 'addressPublic' ? 'lots.seller.addressPublic' : `assets.field.${f}`;

export function LotReviewPage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['admin', 'lot', id],
    queryFn: () => api.get<AdminLot>(`/admin/lots/${id}`),
  });
  const reason = useReasonDialog();
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [basisOpen, setBasisOpen] = useState(false);
  const l = q.data;
  const set = (v: AdminLot) => {
    qc.setQueryData(['admin', 'lot', id], v);
    void qc.invalidateQueries({ queryKey: ['admin', 'lot', id, 'participations'] });
    void qc.invalidateQueries({ queryKey: ['admin', 'moderation'] });
    void qc.invalidateQueries({ queryKey: ['admin', 'lots'] });
  };
  if (!l) return null;
  const inModeration = l.status === 'SUBMITTED';
  const title = l.translations.find((x) => x.source)?.title ?? l.translations[0]?.title;
  return (
    <div className="space-y-4">
      <Link to="/moderation" className="text-sm text-brand-700">
        ← {t('lots.admin.queue')}
      </Link>
      <PageTitle actions={<Badge tone={lotTone(l.status)}>{t(`lots.lotStatus.${l.status}`)}</Badge>}>
        {title}
      </PageTitle>
      <p className="text-xs text-slate-500">
        {t('lots.admin.version', { card: l.cardVersion, rules: l.rulesVersion })}
      </p>
      {l.quarantine && (
        <Alert tone="red">
          {t('lots.admin.quarantine', {
            until: formatAlmaty(l.quarantine.endsAt),
            reason: l.quarantine.reason,
          })}
        </Alert>
      )}
      {l.previousLots > 0 && (
        <Alert tone="yellow">{t('lots.admin.previousLots', { n: l.previousLots })}</Alert>
      )}
      {l.withdrawRequestedAt && l.status === 'PUBLISHED' && (
        <Alert tone="yellow">
          {t('lots.admin.withdrawRequested', { reason: l.withdrawRequestReason ?? '' })}
        </Alert>
      )}
      {l.rejectionReason && l.status !== 'PUBLISHED' && <Alert tone="gray">{l.rejectionReason}</Alert>}

      <div className="grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <h2 className="mb-2 font-semibold">{t('lots.admin.card')}</h2>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            <dt className="text-slate-500">{t('lots.admin.seller')}</dt>
            <dd>
              <Link className="text-brand-700" to={`/users/${l.seller.id}`}>
                {l.seller.fullName}
              </Link>{' '}
              <span className="font-mono text-xs">{l.seller.maskedIin}</span>
              {l.seller.org && (
                <div className="text-xs text-slate-500">
                  <Link className="text-brand-700" to={`/organizations/${l.seller.org.id}`}>
                    {t('lots.admin.asCompany', { name: l.seller.org.name })}
                  </Link>
                  {l.seller.org.kind === 'BANK' && (
                    <span className="ml-1 inline-flex">
                      <Badge tone="blue" icon="landmark">
                        <span data-testid="review-bank">{t('bank.term')}</span>
                      </Badge>
                    </span>
                  )}
                  {l.seller.org.bankLicenseNo && <div>{t('bank.admin.license', { no: l.seller.org.bankLicenseNo })}</div>}
                </div>
              )}
            </dd>
            <dt className="text-slate-500">{t('bank.admin.basisBlock')}</dt>
            <dd data-testid="review-basis" data-basis={l.saleBasis}>
              <span className={l.saleBasis !== 'OWNER' ? 'font-medium' : undefined}>{t(`bank.basis.${l.saleBasis ?? 'OWNER'}.title`)}</span>
              {['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(l.status) && (l.seller.org?.kind === 'BANK' || l.saleBasis !== 'OWNER') && (
                <button type="button" className="ml-2 text-xs text-brand-700 underline" onClick={() => setBasisOpen(true)} data-testid="change-basis">
                  {t('bank.admin.changeBasis')}
                </button>
              )}
            </dd>
            <dt className="text-slate-500">{t('assets.ui.kind')}</dt>
            <dd className="inline-flex items-center gap-1.5 font-medium" data-testid="review-kind">
              <Icon name={ASSET_ICON[l.category]} size={16} className="text-seal" />
              {t(`assets.category.${l.category}.one`)}
            </dd>
            <dt className="text-slate-500">{t('lots.seller.city')}</dt>
            <dd>{l.city}</dd>
            {l.addressPublic && (
              <>
                <dt className="text-slate-500">{t('lots.seller.addressPublic')}</dt>
                <dd>{l.addressPublic}</dd>
              </>
            )}
            {l.addressFull && (
              <>
                <dt className="inline-flex items-center gap-1 text-slate-500">
                  {t('lots.seller.addressFull')}
                  <Icon name="lock" size={12} className="text-warn" />
                </dt>
                <dd>{l.addressFull}</dd>
              </>
            )}
          </dl>
          <h3 className="mb-1 mt-4 text-sm font-semibold">{t('assets.ui.details')}</h3>
          <div data-testid="review-attrs">
            <AssetFacts category={l.category} attrs={l.attrs} markPrivate />
          </div>
          <h3 className="mb-1 mt-4 text-sm font-semibold">{t('lots.admin.photos')}</h3>
          <div className="grid grid-cols-4 gap-2">
            {l.files
              .filter((f) => f.kind === 'PHOTO')
              .map((f) => (
                <a key={f.id} href={f.url} target="_blank" rel="noreferrer">
                  <img
                    src={f.previewUrl ?? f.url}
                    alt=""
                    className="aspect-square w-full rounded object-cover"
                  />
                </a>
              ))}
          </div>
          <h3 className="mb-1 mt-4 text-sm font-semibold">{t('lots.admin.documents')}</h3>
          <ul className="space-y-2 text-sm" data-testid="review-docs">
            {(l.docTypes ?? ASSET_DOCS[l.category]).map((d) => {
              const files = l.files.filter((f) => f.kind !== 'PHOTO' && (f.docType === d.type || (d.type === 'other' && !f.docType)));
              const missing = l.missingDocs.includes(d.type);
              if (!files.length && !d.required) return null;
              return (
                <li key={d.type} data-testid={`review-doc-${d.type}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t(`assets.doc.${d.type}`)}</span>
                    {d.required && <span className="text-xs text-slate-500">· {t('assets.ui.docRequired')}</span>}
                    {SALE_BASIS_DOCS[l.saleBasis ?? 'OWNER'].some((x) => x.type === d.type) && (
                      <Badge tone="blue" icon={false}>
                        {t('bank.admin.basisDocs')}
                      </Badge>
                    )}
                    {missing && (
                      <Badge tone="red" icon="triangle">
                        {t('assets.ui.docMissing')}
                      </Badge>
                    )}
                  </div>
                  {files.map((f) => (
                    <a key={f.id} className="block truncate text-brand-700 underline" href={f.url} target="_blank" rel="noreferrer">
                      {f.name}
                    </a>
                  ))}
                </li>
              );
            })}
          </ul>
        </Card>
        <Checklist lot={l} onSaved={set} />
      </div>
      <ListingFeePanel
        lot={l}
        onWaive={() =>
          reason.ask(t('fee.admin.waive'), async (r) => {
            const fee = await api.post<AdminListingFee>(`/admin/lots/${l.id}/listing-fee/waive`, { reason: r }, newIdempotencyKey());
            set({ ...l, listingFee: fee });
          })
        }
        onRefund={() => {
          // One key per dialog: a repeated click returns the saved answer (S146).
          const key = newIdempotencyKey();
          reason.ask(t('fee.admin.refund'), async (r) => {
            const fee = await api.post<AdminListingFee>(`/admin/lots/${l.id}/listing-fee/refund`, { reason: r }, key);
            set({ ...l, listingFee: fee });
          });
        }}
      />
      <Translations lot={l} onSaved={set} />
      {inModeration && <Publish lot={l} onSaved={set} />}
      <RelationsCard kind="lots" id={l.id} />
      {l.auction && <Admissions lotId={l.id} quorum={{ admitted: l.auction.admittedCount, min: l.auction.quorumMin, open: AUCTION_ADMISSION_OPEN.includes(l.auction.status as AuctionStatus) }} />}
      <Card>
        <div className="flex flex-wrap gap-2">
          {inModeration && (
            <>
              <Button
                variant="secondary"
                data-testid="needs-changes"
                onClick={() =>
                  reason.ask(t('lots.admin.needsChanges'), async (r) =>
                    set(await api.post<AdminLot>(`/admin/lots/${l.id}/needs-changes`, { reason: r })),
                  )
                }
              >
                {t('lots.admin.needsChanges')}
              </Button>
              <Button
                variant="danger"
                onClick={() =>
                  reason.ask(t('lots.admin.reject'), async (r) =>
                    set(await api.post<AdminLot>(`/admin/lots/${l.id}/reject`, { reason: r })),
                  )
                }
              >
                {t('lots.admin.reject')}
              </Button>
            </>
          )}
          {l.status === 'PUBLISHED' &&
            l.auction &&
            l.auction.bidsCount === 0 &&
            AUCTION_WITHDRAWABLE.includes(l.auction.status as AuctionStatus) && (
              <Button
                variant="danger"
                data-testid="withdraw"
                onClick={() => setWithdrawOpen(true)}
              >
                {t('lots.admin.withdraw')}
              </Button>
            )}
          {l.auction && (
            <span className="self-center text-sm text-slate-600" data-testid="review-auction">
              {t(`lots.auctionStatus.${l.auction.status}`)} · {formatAlmaty(l.auction.startsAt)} ·{' '}
              {formatTenge(BigInt(l.auction.startPriceTenge))}
              <span className="block text-xs">
                {t('dutch.admin.stop')}: {formatAlmaty(l.auction.admissionClosesAt)}
                {l.auction.dutch && ` · ${t('dutch.admin.dutchStart')}: ${formatAlmaty(l.auction.dutch.startsAt)}`}
                {l.auction.dutchFixed && ` · ${t('dutch.admin.fixed')}: ${formatTenge(BigInt(l.auction.dutchFixed.priceTenge))}`}
              </span>
            </span>
          )}
        </div>
      </Card>
      {reason.dialog}
      {withdrawOpen && <WithdrawDialog lot={l} onClose={() => setWithdrawOpen(false)} onDone={set} />}
      {basisOpen && <SaleBasisDialog lot={l} onClose={() => setBasisOpen(false)} onDone={set} />}
    </div>
  );
}

/** «Взнос продавца»: state, amount, how it ended; «Освободить от взноса» while it is not paid (docs/08 §2). */
function ListingFeePanel({ lot, onWaive, onRefund }: { lot: AdminLot; onWaive: () => void; onRefund: () => void }) {
  const { t } = useTranslation();
  const f = lot.listingFee;
  const label = (f.status === 'NONE' || f.status === 'PENDING') && f.payment?.status === 'PENDING' ? 'PAYING' : f.status === 'NONE' && !f.required ? 'WAIVED' : f.status;
  const canWaive = (f.status === 'NONE' || f.status === 'PENDING') && f.required && !['CLOSED', 'REJECTED', 'WITHDRAWN'].includes(lot.status);
  return (
    <Card>
      <div data-testid="admin-listing-fee" data-status={f.status}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{t('fee.term')}</h2>
          <Badge tone={label === 'PAYING' ? 'blue' : feeTone(label)}>
            <span data-testid="admin-listing-fee-state">{t(`fee.state.${label}`)}</span>
          </Badge>
        </div>
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
          {label !== 'WAIVED' && (
            <>
              <dt className="text-slate-500">{t('fee.amount')}</dt>
              <dd className="font-medium">{formatTiyn(BigInt(f.amountTiyn))}</dd>
            </>
          )}
          {f.paidAt && (
            <>
              <dt className="text-slate-500">{t('fee.state.PAID')}</dt>
              <dd>{formatDateTime(f.paidAt)}</dd>
            </>
          )}
          {f.refund && (
            <>
              <dt className="text-slate-500">{t('wallet.admin.payments.tabRefunds')}</dt>
              <dd>
                {formatTiyn(BigInt(f.refund.amountTiyn))} · {t(`wallet.refundStatus.${f.refund.status}`)}
              </dd>
            </>
          )}
        </dl>
        {f.status === 'WAIVED' && (
          <p className="mt-2 text-sm text-slate-600">
            {f.waiveReason && !['DISABLED', 'BANK'].includes(f.waiveReason) ? t('fee.admin.waivedBy', { reason: f.waiveReason }) : t('fee.admin.waivedSystem')}
          </p>
        )}
        {label === 'WAIVED' && f.status === 'NONE' && <p className="mt-2 text-sm text-slate-600">{t('fee.admin.waivedSystem')}</p>}
        {f.carriedFromLotId && <p className="mt-2 text-sm text-slate-600">{t('fee.carried')}</p>}
        {f.settleReason && f.settledAt && f.status !== 'WAIVED' && (
          <p className="mt-2 text-sm text-slate-600">
            {t('fee.admin.settled', { reason: t(`fee.reason.${f.settleReason}`, { defaultValue: f.settleReason }), when: formatDateTime(f.settledAt) })}
          </p>
        )}
        {f.compensationTiyn > 0 && (
          <p className="mt-1 text-sm text-slate-600">
            {t('fee.admin.dealKept', {
              amount: formatTiyn(BigInt(f.amountTiyn)),
              buyer: formatTiyn(BigInt(f.compensationTiyn)),
              platform: formatTiyn(BigInt(f.amountTiyn - f.compensationTiyn)),
            })}
          </p>
        )}
        {canWaive && (
          <div className="mt-3">
            <Button size="sm" variant="secondary" onClick={onWaive} data-testid="fee-waive">
              {t('fee.admin.waive')}
            </Button>
            <p className="mt-1 text-xs text-slate-500">{t('fee.admin.waiveHint')}</p>
          </div>
        )}
        {f.adminRefundable && (
          <div className="mt-3">
            <Button size="sm" variant="secondary" onClick={onRefund} data-testid="fee-admin-refund">
              {t('fee.admin.refund')}
            </Button>
            <p className="mt-1 text-xs text-slate-500">{t('fee.admin.refundHint')}</p>
          </div>
        )}
      </div>
    </Card>
  );
}

/**
 * Withdrawal with the entry-fee choice (docs/08 §2.2): at the seller's request the fee is kept by default, on the
 * platform's own initiative it is returned; the admin may decide otherwise and says why in the reason.
 */
function WithdrawDialog({ lot, onClose, onDone }: { lot: AdminLot; onClose: () => void; onDone: (l: AdminLot) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const paid = lot.listingFee.status === 'PAID';
  // Stage 16 (docs/09 §3.3): unless the owner turned «удерживать при снятии» on, the deposit always goes back.
  const settings = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => api.get<{ listingFee: { value: { keepOnSellerWithdrawal: boolean } } }>('/admin/settings') });
  const choice = settings.data?.listingFee.value.keepOnSellerWithdrawal ?? false;
  const [picked, setRefund] = useState(!lot.withdrawRequestedAt);
  const refund = choice ? picked : true;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setErr(null);
    try {
      onDone(await api.post<AdminLot>(`/admin/lots/${lot.id}/withdraw`, { reason: text.trim(), ...(paid ? { refundListingFee: refund } : {}) }));
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open title={t('lots.admin.withdraw')} onClose={() => !busy && onClose()}>
      <div className="space-y-3" data-testid="withdraw-dialog">
        {lot.withdrawRequestedAt && <Alert tone="yellow">{t('fee.admin.sellerRequested')}</Alert>}
        <Field label={t('admin.common.reason')}>
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus data-testid="reason-input" />
        </Field>
        {paid && !choice && (
          <p className="rounded-lg border border-line p-3 text-sm" data-testid="withdraw-fee-returned">
            {t('fee.admin.withdrawFee', { amount: formatTiyn(BigInt(lot.listingFee.amountTiyn)) })}: {t('fee.admin.withdrawRefund')}
          </p>
        )}
        {paid && choice && (
          <fieldset className="space-y-2 rounded-lg border border-line p-3">
            <legend className="px-1 text-sm font-medium">{t('fee.admin.withdrawFee', { amount: formatTiyn(BigInt(lot.listingFee.amountTiyn)) })}</legend>
            {([true, false] as const).map((v) => (
              <label key={String(v)} className="flex items-start gap-2 text-sm">
                <input type="radio" name="fee" className="mt-0.5 h-4 w-4" checked={refund === v} onChange={() => setRefund(v)} data-testid={v ? 'withdraw-fee-refund' : 'withdraw-fee-keep'} />
                {t(v ? 'fee.admin.withdrawRefund' : 'fee.admin.withdrawKeep')}
              </label>
            ))}
            <p className="text-xs text-slate-500">{t('fee.admin.withdrawHint')}</p>
          </fieldset>
        )}
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" loading={busy} disabled={text.trim().length < 3} onClick={() => void go()} data-testid="reason-confirm">
            {t('common.confirm')}
          </Button>
        </div>
        {text.trim().length < 3 && <p className="text-xs text-slate-500">{t('admin.common.reasonRequired')}</p>}
      </div>
    </Modal>
  );
}

/** «Изменить основание» (stage 12, guide §8): after the seller sent the lot only an administrator changes it. */
function SaleBasisDialog({ lot, onClose, onDone }: { lot: AdminLot; onClose: () => void; onDone: (l: AdminLot) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const [basis, setBasis] = useState<SaleBasis>(lot.saleBasis ?? 'OWNER');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setErr(null);
    try {
      onDone(await api.put<AdminLot>(`/admin/lots/${lot.id}/sale-basis`, { saleBasis: basis, reason: text.trim() }));
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open title={t('bank.admin.changeBasis')} onClose={() => !busy && onClose()}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{t('bank.admin.changeBasisHint')}</p>
        <Field label={t('bank.basis.label')}>
          <Select value={basis} onChange={(e) => setBasis(e.target.value as SaleBasis)} data-testid="basis-select">
            {SALE_BASES.map((b) => (
              <option key={b} value={b}>
                {t(`bank.basis.${b}.title`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('admin.common.reason')}>
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} data-testid="reason-input" />
        </Field>
        {err && <Alert tone="red">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button loading={busy} disabled={text.trim().length < 3 || basis === lot.saleBasis} onClick={() => void go()} data-testid="reason-confirm">
            {t('common.confirm')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function Checklist({ lot, onSaved }: { lot: AdminLot; onSaved: (l: AdminLot) => void }) {
  const { t, i18n } = useTranslation();
  const errText = useErrorText();
  const [items, setItems] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const basisItems = lot.saleBasisChecklist ?? [];
  useEffect(
    () => setItems(Object.fromEntries([...lot.checklist, ...(lot.saleBasisChecklist ?? [])].map((c) => [c.id, c.checked]))),
    [lot.checklist, lot.saleBasisChecklist],
  );
  const label = (c: AdminLot['checklist'][number]) =>
    i18n.language === 'zh-Hans' ? c.zh : ((c as unknown as Record<string, string>)[i18n.language] ?? c.ru);
  const editable = ['SUBMITTED', 'APPROVED'].includes(lot.status);
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{t('lots.admin.checklist')}</h2>
      <p className="mb-2 text-xs text-slate-500">{t(`assets.category.${lot.category}.one`)}</p>
      <ul className="space-y-2" data-testid="checklist">
        {lot.checklist.map((c) => (
          <li key={c.id}>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                disabled={!editable}
                checked={!!items[c.id]}
                onChange={(e) => {
                  setSaved(false);
                  setItems({ ...items, [c.id]: e.target.checked });
                }}
              />
              {label(c)}
            </label>
          </li>
        ))}
        {basisItems.length > 0 && (
          <li className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-500" data-testid="basis-checklist">
            {t('bank.admin.basisChecklist')} · {t(`bank.basis.${lot.saleBasis}.title`)}
          </li>
        )}
        {basisItems.map((c) => (
          <li key={c.id}>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                disabled={!editable}
                checked={!!items[c.id]}
                onChange={(e) => {
                  setSaved(false);
                  setItems({ ...items, [c.id]: e.target.checked });
                }}
              />
              {label(c)}
            </label>
          </li>
        ))}
      </ul>
      {err && <Alert tone="red">{err}</Alert>}
      {saved && <p className="mt-2 text-sm text-green-700">{t('lots.admin.checklistSaved')}</p>}
      {editable && (
        <Button
          size="sm"
          className="mt-3"
          data-testid="save-checklist"
          onClick={async () => {
            setErr(null);
            setSaved(false);
            try {
              onSaved(await api.put<AdminLot>(`/admin/lots/${lot.id}/checklist`, { items }));
              setSaved(true);
            } catch (e) {
              setErr(errText(e));
            }
          }}
        >
          {t('lots.admin.saveChecklist')}
        </Button>
      )}
    </Card>
  );
}

function Translations({ lot, onSaved }: { lot: AdminLot; onSaved: (l: AdminLot) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const src = lot.translations.find((x) => x.source) ?? lot.translations[0];
  const init = () =>
    Object.fromEntries(
      LANGS.map((l) => [
        l,
        {
          title: lot.translations.find((x) => x.lang === l)?.title ?? '',
          description: lot.translations.find((x) => x.lang === l)?.description ?? '',
        },
      ]),
    );
  const [texts, setTexts] = useState<Record<string, { title: string; description: string }>>(init);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  useEffect(() => setTexts(init()), [lot.translations]); // eslint-disable-line react-hooks/exhaustive-deps
  const editable = ['SUBMITTED', 'APPROVED', 'PUBLISHED'].includes(lot.status);
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{t('lots.admin.translations')}</h2>
      {src && (
        <div className="mb-3 rounded-lg bg-slate-50 p-3 text-sm">
          <div className="text-xs text-slate-500">
            {t('lots.admin.source')} ({src.lang})
          </div>
          <div className="font-medium">{src.title}</div>
          <p className="whitespace-pre-line text-slate-700">{src.description}</p>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {LANGS.map((l) => (
          <div key={l} className="space-y-2 rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
              {l}
              {editable && src && (
                <button
                  className="normal-case text-brand-700"
                  onClick={() =>
                    setTexts({ ...texts, [l]: { title: src.title, description: src.description } })
                  }
                >
                  {t('lots.admin.copySource')}
                </button>
              )}
            </div>
            <Input
              value={texts[l]?.title ?? ''}
              disabled={!editable}
              onChange={(e) => setTexts({ ...texts, [l]: { ...texts[l], title: e.target.value } })}
              data-testid={`tr-title-${l}`}
            />
            <Textarea
              rows={4}
              value={texts[l]?.description ?? ''}
              disabled={!editable}
              onChange={(e) => setTexts({ ...texts, [l]: { ...texts[l], description: e.target.value } })}
              data-testid={`tr-desc-${l}`}
            />
          </div>
        ))}
      </div>
      {msg && (
        <div className="mt-2">
          <Alert tone={msg.tone}>{msg.text}</Alert>
        </div>
      )}
      {editable && (
        <Button
          size="sm"
          className="mt-3"
          data-testid="save-translations"
          onClick={async () => {
            setMsg(null);
            try {
              onSaved(await api.put<AdminLot>(`/admin/lots/${lot.id}/translations`, texts));
              setMsg({ tone: 'green', text: t('admin.common.saved') });
            } catch (e) {
              setMsg({ tone: 'red', text: errText(e) });
            }
          }}
        >
          {t('lots.admin.saveTranslations')}
        </Button>
      )}
    </Card>
  );
}

/** How often the descent price drops: «каждые 21 ч 52 мин» / «каждые 19 мин» / «каждые 2,5 с». */
function everyText(t: (k: string, o?: Record<string, unknown>) => string, ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min >= 60) return t('dutch.admin.hoursMinutes', { h: Math.floor(min / 60), m: min % 60 });
  if (ms >= 60_000) return t('dutch.admin.minutes', { n: min });
  return t('dutch.admin.seconds', { n: String(Math.round(ms / 100) / 10).replace('.', ',') });
}

/**
 * Price and the schedule (docs/08 §3.1): base price, the live session and its first-bid window, the stop of
 * applications (by default `admissionStopHours` before the session) and the descent (on by default, from the moment
 * of publication). The preview is computed with the same `publicationSchedule` the server checks the form with.
 */
function Publish({ lot, onSaved }: { lot: AdminLot; onSaved: (l: AdminLot) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const defaults = lot.auctionDefaults;
  const stopBefore = (start: Date) => new Date(start.getTime() - defaults.admissionStopHours * 3_600_000);
  // 15:00 Almaty of the next day, or later while the stop of applications would be less than two hours away.
  const tomorrow = defaultSessionStart(new Date(), defaults.admissionStopHours);
  const [base, setBase] = useState(String(lot.proposedBaseTenge));
  const selfAdsEnabled = lot.pricing.selfAdsEnabled;
  const [selfAds, setSelfAds] = useState(selfAdsEnabled && lot.selfAdvertising);
  const feeOk = feeSettled(lot.listingFee);
  const [startsAt, setStartsAt] = useState(dateToAlmatyInput(tomorrow));
  const [deadline, setDeadline] = useState(dateToAlmatyInput(new Date(tomorrow.getTime() + 30 * 60_000)));
  const [closes, setCloses] = useState(dateToAlmatyInput(stopBefore(tomorrow)));
  const [closesTouched, setClosesTouched] = useState(false);
  const [dutchOn, setDutchOn] = useState(defaults.dutchEnabled);
  const [dutchNow, setDutchNow] = useState(true);
  const [dutchAt, setDutchAt] = useState(dateToAlmatyInput(new Date()));
  const [fields, setFields] = useState<string[]>(lot.visibleFields);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const baseN = /^\d+$/.test(base) && Number(base) > 0 ? BigInt(base) : null;
  const p = { ...lot.pricing, bidStepBp: 300 };
  const start = baseN ? startPrice(baseN, p) : null;

  const s = almatyInputToDate(startsAt);
  const d = almatyInputToDate(deadline);
  const c = almatyInputToDate(closes);
  const ds = dutchNow ? undefined : (almatyInputToDate(dutchAt) ?? undefined);
  const now = new Date();
  const sched = s && d && c ? publicationSchedule({ startsAt: s, firstBidDeadlineAt: d, admissionClosesAt: c, dutch: { enabled: dutchOn, startsAt: ds } }, now, defaults) : null;

  function changeStart(v: string) {
    setStartsAt(v);
    const ns = almatyInputToDate(v);
    // The stop of applications follows the session until the admin sets it by hand.
    if (ns && !closesTouched) setCloses(dateToAlmatyInput(stopBefore(ns)));
  }

  async function publish() {
    setErr(null);
    if (!s || !d || !c || (!dutchNow && !ds)) return setErr(t('errors.INVALID_SCHEDULE'));
    setBusy(true);
    try {
      onSaved(
        await api.post<AdminLot>(`/admin/lots/${lot.id}/publish`, {
          approvedBaseTenge: base,
          selfAdvertising: selfAds,
          startsAt: s.toISOString(),
          firstBidDeadlineAt: d.toISOString(),
          admissionClosesAt: c.toISOString(),
          dutch: { enabled: dutchOn, ...(ds ? { startsAt: ds.toISOString() } : {}) },
          visibleFields: fields,
        }),
      );
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{t('lots.admin.priceAndSchedule')}</h2>
      <p className="mb-2 text-sm text-slate-600">
        {t('lots.admin.proposedBase', { price: formatTenge(BigInt(lot.proposedBaseTenge)) })}
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label={t('lots.admin.approvedBase')}>
          <Input
            value={base}
            inputMode="numeric"
            onChange={(e) => setBase(e.target.value.replace(/\D/g, ''))}
            data-testid="approved-base"
          />
        </Field>
        <Field label={t('dutch.admin.sessionStart')}>
          <Input
            type="datetime-local"
            value={startsAt}
            onChange={(e) => changeStart(e.target.value)}
            data-testid="starts-at"
          />
        </Field>
        <Field label={t('lots.admin.firstBidDeadline')}>
          <Input
            type="datetime-local"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            data-testid="first-bid-deadline"
          />
        </Field>
        <Field label={t('dutch.admin.admissionCloses')} hint={t('dutch.admin.admissionClosesHint', { hours: defaults.admissionStopHours })}>
          <Input
            type="datetime-local"
            value={closes}
            onChange={(e) => {
              setCloses(e.target.value);
              setClosesTouched(true);
            }}
            data-testid="admission-closes"
          />
        </Field>
        <div className="md:col-span-2">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="h-4 w-4" checked={dutchOn} onChange={(e) => setDutchOn(e.target.checked)} data-testid="dutch-enabled" />
            {t('dutch.admin.dutchToggle')}
          </label>
          {dutchOn && (
            <div className="mt-2 flex flex-wrap items-end gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" name="dutch-start" checked={dutchNow} onChange={() => setDutchNow(true)} data-testid="dutch-start-now" />
                {t('dutch.admin.dutchStartNow')}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="radio" name="dutch-start" checked={!dutchNow} onChange={() => setDutchNow(false)} data-testid="dutch-start-at-choice" />
                {t('dutch.admin.dutchStart')}
              </label>
              {!dutchNow && (
                <Input type="datetime-local" className="max-w-[16rem]" value={dutchAt} onChange={(e) => setDutchAt(e.target.value)} data-testid="dutch-start-at" />
              )}
            </div>
          )}
        </div>
      </div>
      {selfAdsEnabled ? (
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={selfAds}
            onChange={(e) => setSelfAds(e.target.checked)}
          />
          {t('lots.seller.selfAds')}
        </label>
      ) : (
        <p className="mt-3 text-xs text-slate-500">{t('fee.admin.feeOnly', { pct: lot.pricing.feeBp / 100 })}</p>
      )}
      {start !== null && (
        <p
          className="mt-2 rounded-lg bg-brand-50 p-2 text-sm font-medium text-brand-800"
          data-testid="computed"
        >
          {t('lots.admin.computed', {
            start: formatTenge(start),
            deposit: formatTiyn(depositFor(lot.category, start, p)),
            fee: (selfAds ? lot.pricing.feeSelfAdsBp : lot.pricing.feeBp) / 100,
          })}
        </p>
      )}
      {start !== null && baseN !== null && sched && (
        <p className={sched.ok ? 'mt-2 rounded-lg bg-paper p-2 text-sm text-ink-2' : 'mt-2 rounded-lg bg-bad-bg p-2 text-sm text-bad'} data-testid="schedule-preview">
          {!sched.ok
            ? t('errors.INVALID_SCHEDULE')
            : sched.dutchStartsAt && sched.dutchSteps
              ? t('dutch.admin.preview', {
                  base: formatTenge(baseN),
                  start: formatTenge(start),
                  levels: sched.dutchSteps + 1,
                  every: everyText(t, (sched.admissionClosesAt.getTime() - sched.dutchStartsAt.getTime()) / (sched.dutchSteps + 1)),
                  quorum: defaults.quorumMin,
                })
              : t('dutch.admin.previewOff', { start: formatTenge(start), quorum: defaults.quorumMin })}
        </p>
      )}
      <fieldset className="mt-3">
        <legend className="mb-1 text-sm font-medium">{t('lots.admin.visibleFields')}</legend>
        <div className="flex flex-wrap gap-3">
          {lot.publicFields.map((f) => (
            <label key={f} className="flex items-center gap-1 text-sm">
              <input
                type="checkbox"
                checked={fields.includes(f)}
                onChange={(e) => setFields(e.target.checked ? [...fields, f] : fields.filter((x) => x !== f))}
              />
              {t(visibleLabelKey(f))}
            </label>
          ))}
        </div>
      </fieldset>
      {err && (
        <div className="mt-2">
          <Alert tone="red">{err}</Alert>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">{t('lots.admin.publishNote')}</p>
      {!feeOk && (
        <div className="mt-2" data-testid="publish-fee-blocked">
          <Alert tone="yellow">{t('fee.admin.publishBlocked')}</Alert>
        </div>
      )}
      <Button
        className="mt-2"
        loading={busy}
        disabled={!baseN || fields.length === 0 || !feeOk}
        onClick={() => void publish()}
        data-testid="publish"
      >
        {t('lots.admin.publish')}
      </Button>
    </Card>
  );
}
