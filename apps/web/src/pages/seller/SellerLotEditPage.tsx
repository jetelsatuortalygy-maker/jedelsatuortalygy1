import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ASSET_ICON,
  Alert,
  AssetFieldsForm,
  Badge,
  Button,
  Card,
  Field,
  Icon,
  Input,
  Modal,
  PageTitle,
  Select,
  Textarea,
  attrsToValues,
  issuesByPath,
  useErrorText,
  valuesToAttrs,
  type AttrValues,
} from '@jso/ui';
import {
  ASSET_CATEGORIES,
  ASSET_RULES,
  CITIES,
  DEFAULT_PRICING,
  dealFee,
  SALE_BASES,
  formatAlmaty,
  formatTenge,
  formatTiyn,
  isRealEstate,
  lotDocs,
  startPrice,
  type AssetCategory,
  type Lang,
  type SaleBasis,
} from '@jso/shared';
import { api } from '../../lib/api';
import { KycNotice, useKycAllows } from '../cabinet/KycCard';
import { useMe } from '../../lib/auth';
import type { FileRef, PublicRules, SellerLot } from '../../lib/types';
import { lotTone } from './SellerLotsPage';
import { ListingFeeCard } from './ListingFeeCard';

const EMPTY = {
  city: 'Алматы',
  addressFull: '',
  addressPublic: '',
  proposedBaseTenge: '',
  selfAdvertising: false,
  sourceLang: 'ru' as Lang,
  title: '',
  description: '',
  saleBasis: 'OWNER' as SaleBasis,
};
type Form = typeof EMPTY;

const fromLot = (l: SellerLot): Form => ({
  city: l.city,
  addressFull: l.addressFull,
  addressPublic: l.addressPublic,
  proposedBaseTenge: String(l.proposedBaseTenge),
  selfAdvertising: l.selfAdvertising,
  sourceLang: l.sourceLang as Lang,
  title: l.title,
  description: l.description,
  saleBasis: l.saleBasis ?? 'OWNER',
});

/** Step 0 of a new lot: what is being sold (docs/08 §1). The kind decides the fields and the documents. */
function CategoryPicker({ onPick }: { onPick: (c: AssetCategory) => void }) {
  const { t } = useTranslation();
  return (
    <Card>
      <h2 className="text-h4 text-ink">{t('assets.ui.pickTitle')}</h2>
      <p className="mt-1 text-sm text-ink-2">{t('assets.ui.pickHint')}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="category-picker">
        {ASSET_CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onPick(c)}
            data-testid={`pick-${c}`}
            className="flex items-start gap-3 rounded-xl border border-line bg-white p-4 text-left transition-colors hover:border-seal hover:bg-seal-tint/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-seal"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-seal-tint text-seal">
              <Icon name={ASSET_ICON[c]} size={24} />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold text-ink">{t(`assets.category.${c}.one`)}</span>
              <span className="mt-0.5 block text-sm leading-5 text-ink-2">{t(`assets.category.${c}.hint`)}</span>
            </span>
          </button>
        ))}
      </div>
    </Card>
  );
}

export function SellerLotEditPage() {
  const { id } = useParams();
  const isNew = !id;
  const { t } = useTranslation();
  const errText = useErrorText();
  const nav = useNavigate();
  const qc = useQueryClient();
  // Stage 14: sending a lot to moderation needs a verified анкета.
  const canSubmitKyc = useKycAllows('SUBMIT_LOT');
  const lot = useQuery({
    queryKey: ['seller-lot', id],
    queryFn: () => api.get<SellerLot>(`/seller/lots/${id}`),
    enabled: !isNew,
  });
  // The 2% choice exists only while the owner keeps it on (docs/08 §2.4); the numbers come from the server.
  const rulesQ = useQuery({ queryKey: ['rules'], queryFn: () => api.get<PublicRules>('/rules') });
  const selfAdsEnabled = rulesQ.data?.pricing.selfAdsEnabled ?? false;
  const reloadLot = useCallback(() => void qc.invalidateQueries({ queryKey: ['seller-lot', id] }), [qc, id]);
  const [picked, setPicked] = useState<AssetCategory | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [attrs, setAttrs] = useState<AttrValues>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState('');
  useEffect(() => {
    if (lot.data) {
      setForm(fromLot(lot.data));
      setAttrs(attrsToValues(lot.data.category, lot.data.attrs));
    }
  }, [lot.data]);
  const l = lot.data;
  const category: AssetCategory | null = l?.category ?? picked;
  // Stage 12: the basis of sale is offered only to a bank (the server refuses it to anyone else anyway).
  const me = useMe().data;
  const sellerOrgId = l ? l.sellerOrgId : me && me.actingSubject !== 'PERSON' ? me.actingSubject : null;
  const sellerIsBank = !!sellerOrgId && me?.organizations.find((o) => o.id === sellerOrgId)?.kind === 'BANK';
  const editable = isNew || (l && ['DRAFT', 'NEEDS_CHANGES'].includes(l.status));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const pick = (c: AssetCategory) => {
    setPicked(c);
    setAttrs(attrsToValues(c));
    setFieldErrors({});
  };
  const refresh = (data: SellerLot) => {
    qc.setQueryData(['seller-lot', data.id], data);
    void qc.invalidateQueries({ queryKey: ['seller-lots'] });
  };
  const base =
    /^\d+$/.test(form.proposedBaseTenge) && Number(form.proposedBaseTenge) > 0
      ? BigInt(form.proposedBaseTenge)
      : null;

  async function run(fn: () => Promise<void>) {
    setMsg(null);
    setBusy(true);
    try {
      await fn();
      setFieldErrors({});
    } catch (e) {
      setFieldErrors(issuesByPath(e));
      setMsg({ tone: 'red', text: errText(e) });
    } finally {
      setBusy(false);
    }
  }

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!category) return;
    void run(async () => {
      const { saleBasis, ...card } = form;
      const body = {
        ...card,
        attrs: valuesToAttrs(category, attrs, isNew ? 'create' : 'update'),
        ...(sellerIsBank || saleBasis !== (l?.saleBasis ?? 'OWNER') ? { saleBasis } : {}),
      };
      if (isNew) {
        const created = await api.post<SellerLot>('/seller/lots', { ...body, category });
        refresh(created);
        nav(`/cabinet/lots/${created.id}`, { replace: true });
      } else {
        refresh(await api.patch<SellerLot>(`/seller/lots/${id}`, body));
        setMsg({ tone: 'green', text: t('lots.seller.saved') });
      }
    });
  };

  const upload = (kind: string, file: File, docType?: string) =>
    run(async () => {
      const fd = new FormData();
      fd.append('kind', kind);
      fd.append('file', file);
      const up = await api.request<{ id: string }>('/files', { method: 'POST', body: fd });
      refresh(await api.post<SellerLot>(`/seller/lots/${id}/files`, { fileId: up.id, ...(docType ? { docType } : {}) }));
    });
  const remove = (fileId: string) =>
    run(async () => refresh(await api.del<SellerLot>(`/seller/lots/${id}/files/${fileId}`)));
  const submit = () => run(async () => refresh(await api.post<SellerLot>(`/seller/lots/${id}/submit`)));
  const requestWithdraw = () =>
    run(async () => {
      refresh(await api.post<SellerLot>(`/seller/lots/${id}/withdraw-request`, { reason: withdrawReason }));
      setWithdrawOpen(false);
    });

  if (!isNew && !l) return null;
  if (isNew && !category)
    return (
      <div className="space-y-4">
        <Link to="/cabinet/lots" className="text-sm text-brand-700">
          ← {t('lots.seller.myLots')}
        </Link>
        <PageTitle>{t('lots.seller.newLot')}</PageTitle>
        <CategoryPicker onPick={pick} />
      </div>
    );
  if (!category) return null;
  const rules = ASSET_RULES[category];
  const realEstate = isRealEstate(category);
  const photos = l?.files.filter((f) => f.kind === 'PHOTO') ?? [];
  const docs = l?.files.filter((f) => f.kind !== 'PHOTO') ?? [];
  const fieldError = (k: string) => {
    const code = fieldErrors[k];
    return code ? t(`errors.${code}`) : undefined;
  };
  const input = (k: keyof Form, label: ReactNode, extra: Record<string, unknown> = {}, hint?: string) => (
    <Field label={label} hint={hint} error={fieldError(k)}>
      <Input
        value={String(form[k])}
        onChange={(e) => set(k, e.target.value as never)}
        disabled={!editable}
        aria-invalid={fieldErrors[k] ? true : undefined}
        data-testid={`lot-${k}`}
        {...extra}
      />
    </Field>
  );
  const optional = (label: string) => (
    <>
      {label} <span className="text-ink-3">· {t('assets.ui.optional')}</span>
    </>
  );
  const missing = [
    ...(rules.photosRequired && photos.length === 0 ? [t('assets.ui.missingPhoto')] : []),
    ...(l?.missingDocs ?? []).map((d) => t(`assets.doc.${d}`)),
    ...(l?.listingFee.required && !['PAID', 'WAIVED'].includes(l.listingFee.status) ? [t('fee.missing')] : []),
  ];

  return (
    <div className="space-y-4">
      <Link to="/cabinet/lots" className="text-sm text-brand-700">
        ← {t('lots.seller.myLots')}
      </Link>
      <PageTitle actions={l && <Badge tone={lotTone(l.status)}>{t(`lots.lotStatus.${l.status}`)}</Badge>}>
        {isNew ? t('lots.seller.newLot') : l?.title}
      </PageTitle>
      {l?.rejectionReason && ['NEEDS_CHANGES', 'REJECTED', 'WITHDRAWN'].includes(l.status) && (
        <Alert tone={l.status === 'NEEDS_CHANGES' ? 'yellow' : 'red'} title={t('lots.seller.moderatorNote')}>
          {l.rejectionReason}
        </Alert>
      )}
      {l?.auction && l.startPriceTenge && (
        <Alert tone="green">
          {t('lots.seller.auctionInfo', {
            when: formatAlmaty(l.auction.startsAt),
            price: formatTenge(BigInt(l.startPriceTenge)),
          })}
        </Alert>
      )}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <form onSubmit={save} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2.5" data-testid="lot-kind">
              <span className="inline-flex items-center gap-2 font-semibold text-ink">
                <Icon name={ASSET_ICON[category]} size={20} className="text-seal" />
                {t(`assets.category.${category}.one`)}
              </span>
              {isNew ? (
                <button type="button" className="text-sm font-medium text-seal hover:underline" onClick={() => setPicked(null)} data-testid="change-kind">
                  {t('assets.ui.changeKind')}
                </button>
              ) : (
                <span className="text-xs text-ink-3">{t('assets.ui.kindFixed')}</span>
              )}
            </div>
            {(sellerIsBank || form.saleBasis !== 'OWNER') && (
              <SaleBasisPicker value={form.saleBasis} onChange={(b) => set('saleBasis', b)} disabled={!editable || !sellerIsBank} />
            )}
            <section className="space-y-3">
              <h2 className="font-semibold">{t('assets.ui.details')}</h2>
              <AssetFieldsForm
                category={category}
                values={attrs}
                onChange={(k, v) => setAttrs((a) => ({ ...a, [k]: v }))}
                errors={fieldErrors}
                disabled={!editable}
              />
            </section>
            <section className="space-y-3">
              <h2 className="font-semibold">{t('assets.ui.place')}</h2>
              <Field label={realEstate || category === 'VEHICLE' ? t('lots.seller.city') : t('assets.ui.cityIntangible')}>
                <Select value={form.city} onChange={(e) => set('city', e.target.value)} disabled={!editable} data-testid="lot-city">
                  {CITIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              </Field>
              {input(
                'addressPublic',
                rules.addressPublicRequired ? t('lots.seller.addressPublic') : optional(t('lots.seller.addressPublic')),
                {},
                rules.addressPublicRequired ? t('lots.seller.addressPublicHint') : t('assets.ui.addressPublicOptional'),
              )}
              {input(
                'addressFull',
                rules.addressFullRequired ? t('lots.seller.addressFull') : optional(t('lots.seller.addressFull')),
                {},
                rules.addressFullRequired
                  ? t('lots.seller.addressFullHint')
                  : category === 'VEHICLE'
                    ? t('assets.ui.addressFullVehicle')
                    : t('assets.ui.addressFullOptional'),
              )}
            </section>
            {input(
              'proposedBaseTenge',
              t('lots.seller.base'),
              { inputMode: 'numeric' },
              base
                ? t('lots.seller.baseHint', {
                    pct: DEFAULT_PRICING.startPriceBp / 100,
                    start: formatTenge(startPrice(base)),
                  })
                : undefined,
            )}
            {selfAdsEnabled && (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4"
                  checked={form.selfAdvertising}
                  disabled={!editable}
                  onChange={(e) => set('selfAdvertising', e.target.checked)}
                  data-testid="lot-selfAds"
                />
                {t('lots.seller.selfAds')}
              </label>
            )}
            {/* Stage 16 (docs/09 §3.3): one rate read from the settings, with an example on the proposed base price. */}
            {rulesQ.data && (
              <div className="rounded-lg bg-paper px-4 py-3 text-sm" data-testid="lot-commission">
                <div className="font-medium text-ink">
                  {t('pt.fee.title', { pct: (form.selfAdvertising && selfAdsEnabled ? rulesQ.data.pricing.feeSelfAdsBp : rulesQ.data.pricing.feeBp) / 100 })}
                </div>
                {base !== null && (
                  <p className="mt-1 text-ink-2" data-testid="lot-commission-example">
                    {t('pt.fee.example', {
                      price: formatTenge(base),
                      fee: formatTiyn(dealFee(base, form.selfAdvertising && selfAdsEnabled ? rulesQ.data.pricing.feeSelfAdsBp : rulesQ.data.pricing.feeBp)),
                    })}
                  </p>
                )}
                {!selfAdsEnabled && <p className="mt-1 text-[13px] text-ink-3">{t('pt.fee.noChoice')}</p>}
              </div>
            )}
            <Field label={t('lots.seller.sourceLang')}>
              <Select
                value={form.sourceLang}
                onChange={(e) => set('sourceLang', e.target.value as Lang)}
                disabled={!editable}
              >
                <option value="ru">Русский</option>
                <option value="kk">Қазақша</option>
                <option value="en">English</option>
                <option value="zh-Hans">中文</option>
              </Select>
            </Field>
            {input('title', t('lots.seller.titleField'))}
            <Field label={t('lots.seller.description')} hint={t('lots.seller.descriptionHint')} error={fieldError('description')}>
              <Textarea
                rows={5}
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
                disabled={!editable}
                data-testid="lot-description"
              />
            </Field>
            {editable && (
              <Button type="submit" loading={busy} data-testid="lot-save">
                {isNew ? t('lots.seller.create') : t('lots.seller.save')}
              </Button>
            )}
          </form>
        </Card>
        {l && (
          <div className="space-y-4">
            <Card>
              <h2 className="mb-2 font-semibold">{t('lots.seller.photos')}</h2>
              {!rules.photosRequired && <p className="mb-2 text-xs text-slate-500">{t('assets.ui.photosOptional')}</p>}
              <div className="grid grid-cols-3 gap-2" data-testid="lot-photos">
                {photos.map((p) => (
                  <div key={p.id} className="relative">
                    <img
                      src={p.previewUrl ?? p.url}
                      alt=""
                      className="aspect-square w-full rounded object-cover"
                    />
                    {editable && (
                      <button
                        className="absolute right-1 top-1 rounded bg-white/90 px-1.5 text-xs text-red-700"
                        onClick={() => void remove(p.id)}
                        aria-label={t('lots.seller.remove')}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {editable && (
                <FilePick
                  label={t('lots.seller.addPhoto')}
                  accept="image/jpeg,image/png,image/webp"
                  testId="add-photo"
                  onFile={(f) => void upload('PHOTO', f)}
                />
              )}
            </Card>
            <Card>
              <h2 className="mb-1 font-semibold">{t('lots.seller.documents')}</h2>
              <p className="mb-3 text-xs text-slate-500">{t('assets.ui.documentsHint')}</p>
              <ul className="space-y-3" data-testid="lot-docs">
                {(l.docTypes ?? lotDocs(category, l.saleBasis)).map((d) => (
                  <DocRow
                    key={d.type}
                    type={d.type}
                    required={d.required}
                    files={docs.filter((f) => f.docType === d.type || (d.type === 'other' && !f.docType))}
                    editable={!!editable}
                    onUpload={(f) => void upload(d.type === 'other' ? 'OTHER' : 'OWNERSHIP_DOC', f, d.type)}
                    onRemove={(fileId) => void remove(fileId)}
                  />
                ))}
              </ul>
            </Card>
            <ListingFeeCard lotId={l.id} lotStatus={l.status} feePct={l.feePercentBp / 100} onChanged={reloadLot} />
            {editable && (
              <Card>
                <p className="mb-3 text-sm text-slate-600">{t('lots.seller.submitHint')}</p>
                {missing.length > 0 ? (
                  <div className="mb-3 rounded-lg bg-warn-bg px-3 py-2.5 text-sm text-warn" data-testid="submit-missing">
                    <div className="font-medium">{t('assets.ui.missingTitle')}</div>
                    <ul className="mt-1 list-disc pl-5">
                      {missing.map((m) => (
                        <li key={m}>{m}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="mb-3 flex items-center gap-1.5 text-sm text-ok" data-testid="submit-ready">
                    <Icon name="checkCircle" size={16} />
                    {t('assets.ui.readyToSubmit')}
                  </p>
                )}
                <div className="mb-3 empty:hidden">
                  <KycNotice action="SUBMIT_LOT" />
                </div>
                <Button
                  className="w-full"
                  loading={busy}
                  disabled={!canSubmitKyc}
                  onClick={() => void submit()}
                  data-testid="lot-submit"
                >
                  {t('lots.seller.submit')}
                </Button>
              </Card>
            )}
            {l.status === 'PUBLISHED' &&
              l.auction &&
              ['SCHEDULED', 'WAIT_FIRST_BID', 'PAUSED'].includes(l.auction.status) && (
                <Card>
                  {l.withdrawRequestedAt ? (
                    <p className="text-sm text-slate-600">
                      {t('lots.seller.withdrawRequested', { when: formatAlmaty(l.withdrawRequestedAt) })}
                    </p>
                  ) : (
                    <>
                      <p className="mb-3 text-xs text-slate-500">{t('lots.seller.withdrawWarning')}</p>
                      <Button
                        variant="secondary"
                        onClick={() => setWithdrawOpen(true)}
                        data-testid="withdraw-request"
                      >
                        {t('lots.seller.withdrawRequest')}
                      </Button>
                    </>
                  )}
                </Card>
              )}
          </div>
        )}
      </div>
      <Modal
        open={withdrawOpen}
        title={t('lots.seller.withdrawRequest')}
        onClose={() => setWithdrawOpen(false)}
      >
        <div className="space-y-3">
          <Field label={t('lots.seller.withdrawReason')}>
            <Textarea
              rows={3}
              value={withdrawReason}
              onChange={(e) => setWithdrawReason(e.target.value)}
              data-testid="withdraw-reason"
            />
          </Field>
          <Button
            className="w-full"
            disabled={withdrawReason.trim().length < 3}
            loading={busy}
            onClick={() => void requestWithdraw()}
            data-testid="withdraw-confirm"
          >
            {t('common.confirm')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/** «Основание продажи» (stage 12): an ordinary sale, pledged property or property on the bank's balance. */
function SaleBasisPicker({ value, onChange, disabled }: { value: SaleBasis; onChange: (b: SaleBasis) => void; disabled: boolean }) {
  const { t } = useTranslation();
  return (
    <fieldset className="space-y-2" data-testid="sale-basis">
      <legend className="font-semibold">{t('bank.basis.label')}</legend>
      <div className="grid gap-2">
        {SALE_BASES.map((b) => (
          <label
            key={b}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${value === b ? 'border-seal bg-seal-tint/40' : 'border-line bg-white'} ${disabled ? 'cursor-default opacity-80' : ''}`}
          >
            <input
              type="radio"
              name="saleBasis"
              className="mt-0.5"
              checked={value === b}
              disabled={disabled}
              onChange={() => onChange(b)}
              data-testid={`basis-${b}`}
            />
            <span className="min-w-0">
              <span className="block font-medium text-ink">{t(`bank.basis.${b}.title`)}</span>
              <span className="mt-0.5 block text-xs leading-5 text-ink-2">{t(`bank.basis.${b}.hint`)}</span>
            </span>
          </label>
        ))}
      </div>
      {value !== 'OWNER' && <p className="text-xs text-ink-3">{t('bank.basis.extraDocs')}</p>}
      {disabled && value !== 'OWNER' && <p className="text-xs text-ink-3">{t('bank.basis.onlyBanks')}</p>}
    </fieldset>
  );
}

/** One document type of the kind: required or optional, how many files, upload into this type. */
function DocRow({
  type,
  required,
  files,
  editable,
  onUpload,
  onRemove,
}: {
  type: string;
  required: boolean;
  files: FileRef[];
  editable: boolean;
  onUpload: (f: File) => void;
  onRemove: (fileId: string) => void;
}) {
  const { t } = useTranslation();
  const missing = required && files.length === 0;
  return (
    <li className="rounded-lg border border-line p-3" data-testid={`doc-${type}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t(`assets.doc.${type}`)}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs">
            <span className={required ? 'font-medium text-ink-2' : 'text-ink-3'}>
              {t(required ? 'assets.ui.docRequired' : 'assets.ui.docOptional')}
            </span>
            <span className={missing ? 'text-bad' : files.length ? 'text-ok' : 'text-ink-3'}>
              {files.length ? t('assets.ui.docUploaded', { n: files.length }) : t(missing ? 'assets.ui.docMissing' : 'assets.ui.docNone')}
            </span>
          </div>
        </div>
        {editable && (
          <FilePick label={t('assets.ui.upload')} accept="application/pdf,image/jpeg,image/png" testId={`upload-${type}`} onFile={onUpload} />
        )}
      </div>
      {files.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm">
          {files.map((d) => (
            <li key={d.id} className="flex justify-between gap-2">
              <a href={d.url} target="_blank" rel="noreferrer" className="truncate text-brand-700">
                📄 {d.name}
              </a>
              {editable && (
                <button className="text-xs text-red-700" onClick={() => onRemove(d.id)}>
                  {t('lots.seller.remove')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function FilePick({
  label,
  accept,
  onFile,
  testId,
}: {
  label: string;
  accept: string;
  onFile: (f: File) => void;
  testId: string;
}) {
  return (
    <label className="inline-flex shrink-0 cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50">
      + {label}
      <input
        type="file"
        accept={accept}
        className="hidden"
        data-testid={testId}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onFile(f);
          e.target.value = '';
        }}
      />
    </label>
  );
}
