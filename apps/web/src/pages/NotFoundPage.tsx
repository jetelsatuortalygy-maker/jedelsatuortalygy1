import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-semibold">{t('common.notFound')}</h1>
      <Link to="/" className="mt-4 inline-block text-brand-700 underline">
        {t('common.home')}
      </Link>
    </div>
  );
}
