import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Icon, PageTitle, Spinner, currentLang } from '@jso/ui';
import { useOperator } from '../lib/rules';
import type { CompanyInfo, OperatorPublic } from '../lib/types';

type Lang = keyof CompanyInfo['about'];

/** The company's text in the current language, falling back to Russian (the admin fills Russian first). */
function localized(v: Partial<Record<Lang, string>> | undefined, lang: string): string {
  if (!v) return '';
  return (v[lang as Lang] || v.ru || '').trim();
}

/** Filled enough to be shown: a name, or at least one way to reach the company. */
export function companyFilled(op: OperatorPublic | undefined): boolean {
  const c = op?.company;
  return !!c && !!(c.name?.trim() || c.phone?.trim() || c.email?.trim());
}

/** Contacts as label → value rows; empty values are left out. */
function ContactRows({ op }: { op: OperatorPublic }) {
  const { t } = useTranslation();
  const c = op.company ?? {};
  const wa = c.whatsapp?.trim();
  const tg = c.telegram?.trim();
  const rows: Array<[string, ReactNode, string]> = [];
  if (c.address?.trim()) rows.push([t('pt.about.address'), c.address, 'address']);
  if (c.phone?.trim())
    rows.push([
      t('pt.about.phone'),
      <a key="p" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="tnum text-seal hover:underline">
        {c.phone}
      </a>,
      'phone',
    ]);
  if (c.email?.trim())
    rows.push([
      t('pt.about.email'),
      <a key="e" href={`mailto:${c.email}`} className="text-seal hover:underline">
        {c.email}
      </a>,
      'email',
    ]);
  if (c.hours?.trim()) rows.push([t('pt.about.hours'), c.hours, 'hours']);
  if (wa) rows.push([t('pt.about.whatsapp'), wa, 'whatsapp']);
  if (tg) rows.push([t('pt.about.telegram'), tg, 'telegram']);
  return (
    <dl className="j-money">
      {rows.map(([k, v, id]) => (
        <div key={id} data-testid={`company-${id}`}>
          <dt>{k}</dt>
          <dd className="!font-normal text-right">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** «О компании» (docs/09 §3.8): who runs the platform and how to reach it; the status note while the ТОО is registered. */
export function AboutPage() {
  const { t } = useTranslation();
  const q = useOperator();
  if (q.isLoading) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  const op = q.data ?? {};
  const c = op.company ?? {};
  const lang = currentLang();
  const about = localized(c.about, lang);
  const status = localized(c.status, lang);
  const filled = companyFilled(op);
  return (
    <div className="mx-auto max-w-3xl space-y-4 xl:px-12">
      <PageTitle>{t('pt.about.title')}</PageTitle>
      {!filled ? (
        <section
          className="rounded-xl bg-white p-5 text-ink-2 shadow-line md:p-7"
          data-testid="company-empty"
        >
          {t('pt.about.empty')}
        </section>
      ) : (
        <>
          <section className="rounded-xl bg-white p-5 shadow-line md:p-7" data-testid="company-card">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-h3 text-ink" data-testid="company-name">
                {c.name || t('common.appName')}
              </h2>
              {status && (
                <Badge tone="yellow">
                  <span data-testid="company-status">{status}</span>
                </Badge>
              )}
            </div>
            {about && (
              <p className="mt-3 whitespace-pre-line text-body text-ink-2" data-testid="company-about">
                {about}
              </p>
            )}
          </section>
          <section className="rounded-xl bg-white p-5 shadow-line md:p-7">
            <h2 className="mb-2 text-h4 text-ink">{t('pt.about.contacts')}</h2>
            <ContactRows op={op} />
            {c.mapUrl && (
              <a
                href={c.mapUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-seal hover:underline"
              >
                <Icon name="globe" size={14} />
                {t('pt.about.map')}
              </a>
            )}
          </section>
        </>
      )}
      {(op.legalName || op.bin || op.address) && (
        <section className="rounded-xl bg-white p-5 shadow-line md:p-7" data-testid="company-requisites">
          <h2 className="mb-2 text-h4 text-ink">{t('pt.about.requisites')}</h2>
          <dl className="j-money">
            {op.legalName && (
              <div>
                <dt>{t('pt.about.legalName')}</dt>
                <dd className="!font-normal text-right">{op.legalName}</dd>
              </div>
            )}
            {op.bin && (
              <div>
                <dt>{t('ds.footer.bin')}</dt>
                <dd className="tnum !font-normal">{op.bin}</dd>
              </div>
            )}
            {op.address && (
              <div>
                <dt>{t('pt.about.address')}</dt>
                <dd className="!font-normal text-right">{op.address}</dd>
              </div>
            )}
          </dl>
        </section>
      )}
    </div>
  );
}

/** «Кто мы и как связаться» on the home page: shown once the company is filled in the admin. */
export function CompanyBlock() {
  const { t } = useTranslation();
  const op = useOperator().data;
  if (!op || !companyFilled(op)) return null;
  const c = op.company ?? {};
  const about = localized(c.about, currentLang());
  const status = localized(c.status, currentLang());
  return (
    <section
      aria-labelledby="company-h"
      className="mt-8 rounded-xl bg-white p-5 shadow-line md:p-7"
      data-testid="home-company"
    >
      <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,360px)] md:gap-8">
        <div className="min-w-0">
          <h2 id="company-h" className="text-h4 text-ink">
            {t('pt.about.home')}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-semibold text-ink">{c.name || t('common.appName')}</span>
            {status && <Badge tone="yellow">{status}</Badge>}
          </div>
          {about && (
            <p className="mt-2 line-clamp-4 whitespace-pre-line text-sm leading-5 text-ink-2">{about}</p>
          )}
          <Link
            to="/about"
            className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-seal hover:underline"
            data-testid="home-company-more"
          >
            {t('pt.about.more')}
            <Icon name="arrowRight" size={14} />
          </Link>
        </div>
        <ContactRows op={op} />
      </div>
    </section>
  );
}
