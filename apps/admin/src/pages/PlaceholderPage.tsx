import { useTranslation } from 'react-i18next';
import { Alert, PageTitle } from '@jso/ui';

export function PlaceholderPage({ menuKey, stage }: { menuKey: string; stage: number }) {
  const { t } = useTranslation();
  return (
    <div>
      <PageTitle>{t(`admin.menu.${menuKey}`)}</PageTitle>
      <Alert tone="gray">
        {t('admin.comingSoon')} {stage > 0 ? `(#${stage})` : ''}
      </Alert>
    </div>
  );
}
