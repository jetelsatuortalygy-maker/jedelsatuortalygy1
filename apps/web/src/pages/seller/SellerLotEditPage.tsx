import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  PageTitle,
  Select,
  Textarea,
  useErrorText,
} from '@jso/ui';
import { CITIES, DEFAULT_PRICING, formatAlmaty, formatTenge, startPrice, type Lang } from '@jso/shared';
import { api } from '../../lib/api';
import type { SellerLot } from '../../lib/types';
import { lotTone } from './SellerLotsPage';

const EMPTY = {
  cadastralNumber: '',
  city: 'Алматы',
  addressFull: '',
  addressPublic: '',
  areaM2: '',
  rooms: '2',
  floor: '1',
  floorsTotal: '9',
  proposedBaseTenge: '',
  selfAdvertising: false,
  sourceLang: 'ru' as Lang,
  title: '',
  description: '',
};
type Form = typeof EMPTY;

const fromLot = (l: SellerLot): Form => ({
  cadastralNumber: l.cadastralNumber,
  city: l.city,
  addressFull: l.addressFull,
  addressPublic: l.addressPublic,
  areaM2: l.areaM2,
  rooms: String(l.rooms),
  floor: String(l.floor),
  floorsTotal: String(l.floorsTotal),
  proposedBaseTenge: String(l.proposedBaseTenge),
  selfAdvertising: l.selfAdvertising,
  sourceLang: l.sourceLang as Lang,
  title: l.title,
  description: l.description,
});

export function SellerLotEditPage() {
  const { id } = useParams();
  const isNew = !id;
  const { t } = useTranslation();
  const errText = useErrorText();
  const nav = useNavigate();
  const qc = useQueryClient();
  const lot = useQuery({
    queryKey: ['seller-lot', id],
    queryFn: () => api.get<SellerLot>(`/seller/lots/${id}`),
    enabled: !isNew,
  });
  const [form, setForm] = useState<Form>(EMPTY);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState('');
  useEffect(() => {
    if (lot.data) setForm(fromLot(lot.data));
  }, [lot.data]);
  const l = lot.data;
  const editable = isNew || (l && ['DRAFT', 'NEEDS_CHANGES'].includes(l.status));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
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
    } catch (e) {
      setMsg({ tone: 'red', text: errText(e) });
    } finally {
      setBusy(false);
    }
  }

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const body = {
        ...form,
        rooms: Number(form.rooms),
        floor: Number(form.floor),
        floorsTotal: Number(form.floorsTotal),
      };
      if (isNew) {
        const created = await api.post<SellerLot>('/seller/lots', body);
        refresh(created);
        nav(`/cabinet/lots/${created.id}`, { replace: true });
      } else {
        refresh(await api.patch<SellerLot>(`/seller/lots/${id}`, body));
        setMsg({ tone: 'green', text: t('lots.seller.saved') });
      }
    });
  };

  const upload = (kind: string, file: File) =>
    run(async () => {
      const fd = new FormData();
      fd.append('kind', kind);
      fd.append('file', file);
      const up = await api.request<{ id: string }>('/files', { method: 'POST', body: fd });
      refresh(await api.post<SellerLot>(`/seller/lots/${id}/files`, { fileId: up.id }));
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
  const photos = l?.files.filter((f) => f.kind === 'PHOTO') ?? [];
  const docs = l?.files.filter((f) => f.kind !== 'PHOTO') ?? [];
  const input = (k: keyof Form, label: string, extra: Record<string, unknown> = {}, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input
        value={String(form[k])}
        onChange={(e) => set(k, e.target.value as never)}
        disabled={!editable}
        data-testid={`lot-${k}`}
        {...extra}
      />
    </Field>
  );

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
          <form onSubmit={save} className="space-y-3">
            <h2 className="font-semibold">{t('lots.seller.card')}</h2>
            {input(
              'cadastralNumber',
              t('lots.seller.cadastral'),
              { placeholder: '20:316:012:345' },
              t('lots.seller.cadastralHint'),
            )}
            <Field label={t('lots.seller.city')}>
              <Select value={form.city} onChange={(e) => set('city', e.target.value)} disabled={!editable}>
                {CITIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
            {input('addressFull', t('lots.seller.addressFull'), {}, t('lots.seller.addressFullHint'))}
            {input('addressPublic', t('lots.seller.addressPublic'), {}, t('lots.seller.addressPublicHint'))}
            <div className="grid grid-cols-2 gap-3">
              {input('areaM2', t('lots.seller.area'), { inputMode: 'decimal' })}
              {input('rooms', t('lots.seller.rooms'), { type: 'number', min: 1, max: 50 })}
              {input('floor', t('lots.seller.floor'), { type: 'number' })}
              {input('floorsTotal', t('lots.seller.floorsTotal'), { type: 'number', min: 1 })}
            </div>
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
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={form.selfAdvertising}
                disabled={!editable}
                onChange={(e) => set('selfAdvertising', e.target.checked)}
              />
              {t('lots.seller.selfAds')}
            </label>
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
            <Field label={t('lots.seller.description')} hint={t('lots.seller.descriptionHint')}>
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
              <p className="mb-2 text-xs text-slate-500">{t('lots.seller.documentsHint')}</p>
              <ul className="space-y-1 text-sm" data-testid="lot-docs">
                {docs.map((d) => (
                  <li key={d.id} className="flex justify-between gap-2">
                    <a href={d.url} target="_blank" rel="noreferrer" className="truncate text-brand-700">
                      {d.kind === 'OWNERSHIP_DOC' ? '📄 ' : '📎 '}
                      {d.name}
                    </a>
                    {editable && (
                      <button className="text-xs text-red-700" onClick={() => void remove(d.id)}>
                        {t('lots.seller.remove')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {editable && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <FilePick
                    label={t('lots.seller.addOwnership')}
                    accept="application/pdf,image/jpeg,image/png"
                    testId="add-ownership"
                    onFile={(f) => void upload('OWNERSHIP_DOC', f)}
                  />
                  <FilePick
                    label={t('lots.seller.addOther')}
                    accept="application/pdf,image/jpeg,image/png"
                    testId="add-other"
                    onFile={(f) => void upload('OTHER', f)}
                  />
                </div>
              )}
            </Card>
            {editable && (
              <Card>
                <p className="mb-3 text-sm text-slate-600">{t('lots.seller.submitHint')}</p>
                <Button
                  className="w-full"
                  loading={busy}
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
    <label className="mt-2 inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50">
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
