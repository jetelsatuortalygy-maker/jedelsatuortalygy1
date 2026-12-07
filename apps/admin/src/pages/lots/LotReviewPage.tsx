import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ASSET_ICON, Alert, AssetFacts, Badge, Button, Card, Field, Icon, Input, PageTitle, Textarea, useErrorText } from '@jso/ui';
import {
  ASSET_DOCS,
  LANGS,
  almatyInputToDate,
  dateToAlmatyInput,
  deposit,
  formatAlmaty,
  formatTenge,
  formatTiyn,
  startPrice,
} from '@jso/shared';
import { api } from '../../lib/api';
import { useReasonDialog } from '../../lib/useReason';
import { lotTone, type AdminLot } from './types';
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
                  {t('lots.admin.asCompany', { name: l.seller.org.name })}
                </div>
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
            {ASSET_DOCS[l.category].map((d) => {
              const files = l.files.filter((f) => f.kind !== 'PHOTO' && (f.docType === d.type || (d.type === 'other' && !f.docType)));
              const missing = l.missingDocs.includes(d.type);
              if (!files.length && !d.required) return null;
              return (
                <li key={d.type} data-testid={`review-doc-${d.type}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{t(`assets.doc.${d.type}`)}</span>
                    {d.required && <span className="text-xs text-slate-500">· {t('assets.ui.docRequired')}</span>}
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
      <Translations lot={l} onSaved={set} />
      {inModeration && <Publish lot={l} onSaved={set} />}
      <RelationsCard kind="lots" id={l.id} />
      {l.auction && <Admissions lotId={l.id} />}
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
            ['SCHEDULED', 'WAIT_FIRST_BID', 'PAUSED'].includes(l.auction.status) && (
              <Button
                variant="danger"
                data-testid="withdraw"
                onClick={() =>
                  reason.ask(t('lots.admin.withdraw'), async (r) =>
                    set(await api.post<AdminLot>(`/admin/lots/${l.id}/withdraw`, { reason: r })),
                  )
                }
              >
                {t('lots.admin.withdraw')}
              </Button>
            )}
          {l.auction && (
            <span className="self-center text-sm text-slate-600">
              {t(`lots.auctionStatus.${l.auction.status}`)} · {formatAlmaty(l.auction.startsAt)} ·{' '}
              {formatTenge(BigInt(l.auction.startPriceTenge))}
            </span>
          )}
        </div>
      </Card>
      {reason.dialog}
    </div>
  );
}

function Checklist({ lot, onSaved }: { lot: AdminLot; onSaved: (l: AdminLot) => void }) {
  const { t, i18n } = useTranslation();
  const errText = useErrorText();
  const [items, setItems] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => setItems(Object.fromEntries(lot.checklist.map((c) => [c.id, c.checked]))), [lot.checklist]);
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

function Publish({ lot, onSaved }: { lot: AdminLot; onSaved: (l: AdminLot) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const tomorrow = new Date(Date.now() + 86_400_000);
  tomorrow.setUTCHours(10, 0, 0, 0); // 15:00 Almaty
  const [base, setBase] = useState(String(lot.proposedBaseTenge));
  const [selfAds, setSelfAds] = useState(lot.selfAdvertising);
  const [startsAt, setStartsAt] = useState(dateToAlmatyInput(tomorrow));
  const [deadline, setDeadline] = useState(dateToAlmatyInput(new Date(tomorrow.getTime() + 30 * 60_000)));
  const [fields, setFields] = useState<string[]>(lot.visibleFields);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const baseN = /^\d+$/.test(base) && Number(base) > 0 ? BigInt(base) : null;
  const p = { ...lot.pricing, bidStepBp: 300 };
  const start = baseN ? startPrice(baseN, p) : null;
  async function publish() {
    setErr(null);
    const s = almatyInputToDate(startsAt);
    const d = almatyInputToDate(deadline);
    if (!s || !d) return setErr(t('errors.INVALID_SCHEDULE'));
    setBusy(true);
    try {
      onSaved(
        await api.post<AdminLot>(`/admin/lots/${lot.id}/publish`, {
          approvedBaseTenge: base,
          selfAdvertising: selfAds,
          startsAt: s.toISOString(),
          firstBidDeadlineAt: d.toISOString(),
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
        <Field label={t('lots.admin.startsAt')}>
          <Input
            type="datetime-local"
            value={startsAt}
            onChange={(e) => setStartsAt(e.target.value)}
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
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={selfAds}
          onChange={(e) => setSelfAds(e.target.checked)}
        />
        {t('lots.seller.selfAds')}
      </label>
      {start !== null && (
        <p
          className="mt-2 rounded-lg bg-brand-50 p-2 text-sm font-medium text-brand-800"
          data-testid="computed"
        >
          {t('lots.admin.computed', {
            start: formatTenge(start),
            deposit: formatTiyn(deposit(start, p)),
            fee: (selfAds ? lot.pricing.feeSelfAdsBp : lot.pricing.feeBp) / 100,
          })}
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
      <Button
        className="mt-2"
        loading={busy}
        disabled={!baseN || fields.length === 0}
        onClick={() => void publish()}
        data-testid="publish"
      >
        {t('lots.admin.publish')}
      </Button>
    </Card>
  );
}
