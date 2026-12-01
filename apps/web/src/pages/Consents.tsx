import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { currentLang } from '@jso/ui';
import { api } from '../lib/api';

/** Documents a user must accept at sign-up (versions are stored with the consent). */
const REQUIRED = ['PUBLIC_OFFER', 'PERSONAL_DATA_CONSENT', 'PRIVACY_POLICY'];

interface LegalRow {
  type: string;
  version: number;
  title: string;
}

export function useConsents() {
  const docs = useQuery({
    queryKey: ['legal', currentLang()],
    queryFn: () => api.get<LegalRow[]>(`/legal?lang=${currentLang()}`),
  });
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const list = (docs.data ?? []).filter((d) => REQUIRED.includes(d.type));
  return {
    list,
    checked,
    toggle: (type: string) => setChecked((c) => ({ ...c, [type]: !c[type] })),
    allAccepted: list.length > 0 && list.every((d) => checked[d.type]),
    accepted: list.filter((d) => checked[d.type]).map((d) => ({ type: d.type, version: d.version })),
  };
}

export function Consents({ state }: { state: ReturnType<typeof useConsents> }) {
  const { t } = useTranslation();
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium text-slate-700">{t('auth.register.consents')}</legend>
      {state.list.map((d) => (
        <label key={d.type} className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4"
            checked={!!state.checked[d.type]}
            onChange={() => state.toggle(d.type)}
            data-testid={`consent-${d.type}`}
          />
          <span>
            {t('auth.register.accept')}{' '}
            <Link to={`/rules/${d.type}`} target="_blank" className="text-brand-700 underline">
              «{d.title}»
            </Link>{' '}
            <span className="text-slate-400">v{d.version}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
