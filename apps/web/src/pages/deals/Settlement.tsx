import { useTranslation } from 'react-i18next';
import { Card, Icon, Money, MoneyRows } from '@jso/ui';
import type { NotaryInfo, SettlementView } from '../../lib/types';

/**
 * «Гарантийный взнос + аванс покупателя − комиссия = к выплате / к доплате у нотариуса» (docs/09 §3.4): the same numbers
 * the ledger will post on completion, shown to the seller while the deal runs.
 */
export function SettlementCard({
  settlement,
  feeBp,
  notaryDays,
}: {
  settlement: SettlementView;
  feeBp: number;
  notaryDays?: number;
}) {
  const { t } = useTranslation();
  const s = settlement;
  const debt = s.debtTiyn > 0;
  return (
    <Card>
      <div data-testid="deal-settlement">
        <h2 className="font-semibold">{t('pt.settle.title')}</h2>
        <p className="mb-2 text-[13px] text-ink-3">{t('pt.settle.formula')}</p>
        <MoneyRows
          rows={[
            [t('pt.settle.listing'), <Money key="l" tiyn={s.listingTiyn} />],
            [t('pt.settle.advance'), <Money key="a" tiyn={s.advanceTiyn} />],
            [
              `${t('pt.settle.fee')} ${feeBp / 100}%`,
              <span key="f">
                − <Money tiyn={s.feeTiyn} />
              </span>,
            ],
          ]}
          total={
            debt
              ? [t('pt.settle.debt'), <Money key="d" tiyn={s.debtTiyn} className="text-bad" />]
              : [t('pt.settle.toSeller'), <Money key="s" tiyn={s.toSellerTiyn} />]
          }
        />
        <span
          className="sr-only"
          data-testid="deal-settlement-result"
          data-debt={s.debtTiyn}
          data-to-seller={s.toSellerTiyn}
        />
        {notaryDays ? (
          <p className="mt-2 text-xs text-slate-500">{t('pt.settle.term', { days: notaryDays })}</p>
        ) : null}
      </div>
    </Card>
  );
}

/** The default notary (operator settings) and the term, shown from the moment the deal exists (docs/09 §3.6). */
export function NotaryCard({ notary, days }: { notary: NotaryInfo | null | undefined; days?: number }) {
  const { t } = useTranslation();
  return (
    <Card>
      <div data-testid="deal-notary">
        <h2 className="mb-1 flex items-center gap-2 font-semibold">
          <Icon name="landmark" size={16} />
          {t('pt.notary.title')}
        </h2>
        {notary ? (
          <dl className="text-sm">
            <div className="py-1 font-medium text-ink" data-testid="deal-notary-name">
              {notary.name}
            </div>
            <div className="text-ink-2">{notary.address}</div>
            {notary.phone && (
              <div className="mt-1 text-ink-2">
                {t('pt.notary.phone')}:{' '}
                <a
                  className="tnum text-seal hover:underline"
                  href={`tel:${notary.phone.replace(/[^\d+]/g, '')}`}
                >
                  {notary.phone}
                </a>
              </div>
            )}
            {notary.hours && (
              <div className="text-ink-2">
                {t('pt.notary.hours')}: {notary.hours}
              </div>
            )}
            {notary.note && <div className="mt-1 text-[13px] text-ink-3">{notary.note}</div>}
            {notary.mapUrl && (
              <a
                href={notary.mapUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="mt-1 inline-block text-sm font-medium text-seal hover:underline"
              >
                {t('pt.notary.map')}
              </a>
            )}
          </dl>
        ) : (
          <p className="text-sm text-slate-600">{t('pt.notary.empty')}</p>
        )}
        {days ? (
          <p className="mt-2 text-xs text-slate-500" data-testid="deal-notary-term">
            {t('pt.notary.hint', { days })}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
