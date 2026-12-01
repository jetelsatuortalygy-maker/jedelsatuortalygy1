import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Card } from '@jso/ui';

export function HomePage() {
  const { t } = useTranslation();
  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 px-6 py-10 text-white sm:px-10">
        <h1 className="text-2xl font-bold sm:text-4xl">{t('common.home_.title')}</h1>
        <p className="mt-3 max-w-2xl text-brand-50">{t('common.home_.subtitle')}</p>
        <Link
          to="/rules"
          className="mt-6 inline-block rounded-lg bg-white px-5 py-2.5 font-medium text-brand-700"
        >
          {t('common.nav.rules')}
        </Link>
      </section>
      <Card>
        <p className="text-slate-600">{t('common.tagline')}</p>
      </Card>
    </div>
  );
}
