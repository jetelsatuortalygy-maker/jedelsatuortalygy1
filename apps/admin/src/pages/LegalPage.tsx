import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  Modal,
  PageTitle,
  Textarea,
  formatDateTime,
  useErrorText,
} from '@jso/ui';
import { LANGS } from '@jso/shared';
import { api } from '../lib/api';

interface LegalRow {
  id: string;
  type: string;
  version: number;
  lang: string;
  title: string;
  bodyMd: string;
  effectiveFrom: string;
}
type Texts = Record<string, { title: string; bodyMd: string }>;

export function LegalPage() {
  const { t } = useTranslation();
  const errText = useErrorText();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'legal'], queryFn: () => api.get<LegalRow[]>('/admin/legal') });
  const [edit, setEdit] = useState<{ type: string; texts: Texts } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const rows = q.data ?? [];
  const types = [...new Set(rows.map((r) => r.type))];
  const latest = (type: string) => {
    const v = Math.max(...rows.filter((r) => r.type === type).map((r) => r.version));
    return rows.filter((r) => r.type === type && r.version === v);
  };
  function startEdit(type: string) {
    const cur = latest(type);
    setErr(null);
    setEdit({
      type,
      texts: Object.fromEntries(
        LANGS.map((l) => [
          l,
          {
            title: cur.find((r) => r.lang === l)?.title ?? '',
            bodyMd: cur.find((r) => r.lang === l)?.bodyMd ?? '',
          },
        ]),
      ),
    });
  }
  async function publish() {
    if (!edit) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/admin/legal/${edit.type}/versions`, { texts: edit.texts });
      setEdit(null);
      await qc.invalidateQueries({ queryKey: ['admin', 'legal'] });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <PageTitle>{t('admin.menu.legal')}</PageTitle>
      <Alert tone="blue">{t('admin.legal.note')}</Alert>
      <div className="grid gap-3 md:grid-cols-2">
        {types.map((type) => {
          const cur = latest(type);
          const ru = cur.find((r) => r.lang === 'ru') ?? cur[0];
          return (
            <Card key={type}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs text-slate-500">{type}</div>
                  <div className="font-medium">{ru?.title}</div>
                  <div className="text-xs text-slate-500">
                    {t('admin.legal.version', { v: ru?.version })} ·{' '}
                    {formatDateTime(ru?.effectiveFrom, false)}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => startEdit(type)}
                  data-testid={`legal-edit-${type}`}
                >
                  {t('admin.legal.newVersion')}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
      <Modal
        open={!!edit}
        title={`${edit?.type ?? ''} — ${t('admin.legal.newVersion')}`}
        onClose={() => setEdit(null)}
      >
        {edit && (
          <div className="space-y-4">
            {LANGS.map((l) => (
              <div key={l} className="space-y-2 rounded-lg border border-slate-200 p-3">
                <div className="text-xs font-semibold uppercase text-slate-500">{l}</div>
                <Field label={t('admin.legal.titleField')}>
                  <Input
                    value={edit.texts[l].title}
                    onChange={(e) =>
                      setEdit({
                        ...edit,
                        texts: { ...edit.texts, [l]: { ...edit.texts[l], title: e.target.value } },
                      })
                    }
                  />
                </Field>
                <Field label={t('admin.legal.body')}>
                  <Textarea
                    rows={5}
                    value={edit.texts[l].bodyMd}
                    onChange={(e) =>
                      setEdit({
                        ...edit,
                        texts: { ...edit.texts, [l]: { ...edit.texts[l], bodyMd: e.target.value } },
                      })
                    }
                  />
                </Field>
              </div>
            ))}
            {err && <Alert tone="red">{err}</Alert>}
            <Button
              className="w-full"
              loading={busy}
              onClick={() => void publish()}
              data-testid="legal-publish"
            >
              {t('admin.legal.publish')}
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
