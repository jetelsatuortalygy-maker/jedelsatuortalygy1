import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Catalog } from './lots/CatalogPage';
import { CompanyBlock } from './AboutPage';

/** S01 «Каталог»: title, the asset kinds, «how it works» in four steps, category tabs, filters and lot cards. */
export function HomePage() {
  const { t } = useTranslation();
  const steps = [1, 2, 3, 4].map((n) => ({ n, title: t(`ds.home.s${n}t`), text: t(`ds.home.s${n}x`) }));
  return (
    <div className="xl:px-12">
      <section className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end md:gap-8">
        <div className="min-w-0">
          <h1 className="text-[28px] font-semibold leading-9 tracking-[-0.02em] text-ink md:text-display">
            {t('common.home_.title')}
          </h1>
          <p className="mt-2 max-w-[760px] text-[15px] font-medium leading-6 text-seal md:text-base" data-testid="home-kinds">
            {t('ds.home.kinds')}
          </p>
          <p className="mt-3 max-w-[720px] text-base text-ink-2 md:text-lg md:leading-7">{t('ds.home.lead')}</p>
        </div>
        <Link to="/rules" className="hidden text-[15px] font-medium text-seal hover:underline md:block">
          {t('ds.footer.auctionRules')}
        </Link>
      </section>

      <section aria-labelledby="how-h" className="mt-6 rounded-xl bg-white p-5 shadow-line md:mt-8 md:px-7 md:pb-7 md:pt-6">
        <h2 id="how-h" className="mb-4 text-h4 text-ink md:mb-5">
          {t('ds.home.howTitle')}
        </h2>
        <ol className="grid gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.n} className="flex gap-3.5 md:flex-col md:gap-3">
              <span className="flex items-center gap-3">
                <span className="tnum flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-seal-tint text-sm font-semibold text-seal">
                  {s.n}
                </span>
                {i < 3 && <span aria-hidden className="hidden h-px flex-1 bg-[rgba(18,26,43,.12)] xl:block" />}
              </span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-[15px] font-semibold leading-[22px] text-ink">{s.title}</span>
                <span className="text-sm leading-5 text-ink-2">{s.text}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <Catalog />

      {/* Stage 16 (docs/09 §3.8): who runs the platform, once the company is filled in the admin. */}
      <CompanyBlock />
    </div>
  );
}
