import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Card, PageTitle, Spinner } from '@jso/ui';
import { ASSET_CATEGORIES, formatTenge } from '@jso/shared';
import { api } from '../lib/api';
import { Markdown } from '../lib/Markdown';
import type { PublicRules } from '../lib/types';

const pct = (bp: number) => (bp / 100).toString();

export function RulesPage() {
  const { t, i18n } = useTranslation();
  const rules = useQuery({ queryKey: ['rules'], queryFn: () => api.get<PublicRules>('/rules') });
  const docs = useQuery({
    queryKey: ['legal', i18n.language],
    queryFn: () =>
      api.get<Array<{ type: string; version: number; title: string }>>(`/legal?lang=${i18n.language}`),
  });
  const operator = useQuery({
    queryKey: ['operator'],
    queryFn: () => api.get<Record<string, unknown>>('/operator'),
  });
  const r = rules.data;
  return (
    <div className="space-y-4">
      <PageTitle>{t('web.rules.title')}</PageTitle>
      <Card>
        <h2 className="mb-3 font-semibold">{t('web.rules.keyNumbers')}</h2>
        {!r ? (
          <Spinner />
        ) : (
          <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700" data-testid="rules-list">
            <li>{t('web.rules.startPrice', { pct: pct(r.pricing.startPriceBp) })}</li>
            <li>{t('web.rules.step', { pct: pct(r.pricing.bidStepBp) })}</li>
            <li>{t('web.rules.timer', { sec: r.deadlines.bidTimerSeconds })}</li>
            <li>{t('web.rules.deposit', { pct: pct(r.pricing.depositBp) })}</li>
            <li>
              {r.pricing.selfAdsEnabled
                ? t('web.rules.fee', { pct: pct(r.pricing.feeBp), selfPct: pct(r.pricing.feeSelfAdsBp) })
                : t('fee.rulesFee', { pct: pct(r.pricing.feeBp) })}
            </li>
            <li data-testid="rules-listing-fee">
              {r.listingFee.enabled
                ? t('fee.rules', {
                    amounts: [
                      formatTenge(BigInt(r.listingFee.defaultTenge)),
                      ...ASSET_CATEGORIES.filter((c) => r.listingFee.byCategory[c] !== undefined).map(
                        (c) => `${t(`assets.category.${c}.one`)} — ${formatTenge(BigInt(r.listingFee.byCategory[c] ?? 0))}`,
                      ),
                    ].join('; '),
                  })
                : t('fee.rulesOff')}
            </li>
            <li>
              {t('web.rules.sellerDeadline', {
                hours: r.deadlines.sellerAnswerHours,
                banHours: r.deadlines.sellerBanHours,
                months: r.deadlines.quarantineMonths,
              })}
            </li>
            <li>{t('web.rules.notary', { days: r.deadlines.notaryDays })}</li>
            <li>{t('common.buyerFeeZero')}</li>
          </ul>
        )}
      </Card>
      <Card>
        <h2 className="mb-3 font-semibold">{t('web.rules.documents')}</h2>
        <ul className="divide-y divide-slate-100">
          {docs.data?.map((d) => (
            <li key={d.type} className="flex items-center justify-between py-2 text-sm">
              <Link className="text-brand-700 hover:underline" to={`/rules/${d.type}`}>
                {d.title}
              </Link>
              <span className="text-xs text-slate-400">{t('web.rules.version', { v: d.version })}</span>
            </li>
          ))}
        </ul>
      </Card>
      {operator.data && (
        <Card>
          <h2 className="mb-2 font-semibold">{t('web.rules.operator')}</h2>
          <p className="text-sm text-slate-600">
            {String(operator.data.legalName ?? '')} · {String(operator.data.bin ?? '')} ·{' '}
            {String(operator.data.address ?? '')}
          </p>
        </Card>
      )}
    </div>
  );
}

export function LegalDocPage() {
  const { type } = useParams();
  const { i18n, t } = useTranslation();
  const doc = useQuery({
    queryKey: ['legal', type, i18n.language],
    queryFn: () =>
      api.get<{ title: string; bodyMd: string; version: number }>(`/legal/${type}?lang=${i18n.language}`),
  });
  return (
    <Card>
      <Link to="/rules" className="text-sm text-brand-700">
        ← {t('common.back')}
      </Link>
      {doc.data ? <Markdown className="mt-4" source={doc.data.bodyMd} /> : <Spinner />}
    </Card>
  );
}
