import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, ApiError, Badge, Button, Icon, Modal, Money, currentLang, cx, dutchNow, newIdempotencyKey, useErrorText, useTicker, type AuctionSnapshot, type MySnapshot } from '@jso/ui';
import { canExit, formatAlmaty, formatTenge, formatTiyn } from '@jso/shared';
import { api } from '../../lib/api';
import { ExitButton, PostponedBanner } from './Postponed';

/** The phases before the live session: the descent, the stop of applications and its outcome (docs/08 §3). */
export const PRE_SESSION = ['SCHEDULED', 'DUTCH', 'READY', 'NO_QUORUM'] as const;
export const isPreSession = (status: string) => (PRE_SESSION as readonly string[]).includes(status);

const pad = (n: number) => String(n).padStart(2, '0');
/** «1 д 02:15:07» / «02:15» — a countdown to a server moment. */
export function clockText(ms: number, dayUnit: string): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const hms = h > 0 || d > 0 ? `${pad(h)}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
  return d > 0 ? `${d} ${dayUnit} ${hms}` : hms;
}

const pctText = (bp: number) => String(bp / 100).replace('.', ',');

/**
 * «Спуск цены» on the lot and auction pages: the price of the moment is computed on the client with the server's own
 * function and the server-time offset, so it changes at the level border without asking the server.
 */
export function DutchPanel({ s, skewMs, apply, depositTiyn, lotOpen }: { s: MySnapshot; skewMs: number; apply: (fresh: AuctionSnapshot) => void; depositTiyn: number; lotOpen: boolean }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const now = useTicker(250) + skewMs;
  const price = s.status === 'DUTCH' && !s.dutchFixed ? dutchNow(s, now) : null;
  const [pending, setPending] = useState<{ version: number; amount: number; key: string; changed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Somebody else fixed the price (or the descent is over) while the dialog was open: it is void.
  useEffect(() => {
    if (pending && !busy && (s.dutchFixed || s.status !== 'DUTCH')) setPending(null);
  }, [pending, busy, s.dutchFixed, s.status]);

  const me = s.me;
  const admitted = me?.status === 'ADMITTED';
  const admissionOpen = lotOpen && (s.status === 'SCHEDULED' || s.status === 'DUTCH') && now < Date.parse(s.admissionClosesAt);
  const days = t('lots.card.d');

  function openFix() {
    if (!price) return;
    setErr(null);
    setPending({ version: s.version, amount: price.priceTenge, key: newIdempotencyKey(), changed: false });
  }
  async function confirmFix() {
    if (!pending) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ snapshot: AuctionSnapshot }>(`/auctions/${s.auctionId}/dutch-fix`, { expectedVersion: pending.version, amountTenge: pending.amount }, pending.key);
      apply(r.snapshot);
      setPending(null);
    } catch (e) {
      const fresh = e instanceof ApiError ? (e.details as { snapshot?: AuctionSnapshot } | undefined)?.snapshot : undefined;
      if (fresh) apply(fresh);
      if (e instanceof ApiError && (e.code === 'BID_AMOUNT_MISMATCH' || e.code === 'BID_STALE_VERSION') && fresh && fresh.status === 'DUTCH' && !fresh.dutchFixed) {
        // The level changed on the way: show the new price and ask again (a new request, a new key).
        const p = dutchNow(fresh, Date.now() + skewMs);
        if (p) setPending({ version: fresh.version, amount: p.priceTenge, key: newIdempotencyKey(), changed: true });
      } else if (e instanceof ApiError) {
        setPending(null);
        setErr(errText(e));
      } else {
        setErr(errText(e)); // network trouble: the same key may be sent again safely
      }
    } finally {
      setBusy(false);
    }
  }

  const quorumRow = (
    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm" data-testid="dutch-quorum">
      <span className="font-medium text-ink">{t('dutch.quorum', { n: s.admittedCount, min: s.quorumMin })}</span>
      <span className="text-[13px] text-ink-3">{t('dutch.quorumHint', { min: s.quorumMin })}</span>
    </div>
  );
  const admissionRow = admissionOpen && (
    <p className="text-sm text-ink-2" data-testid="dutch-admission-until">
      {t('dutch.admissionUntil', { when: formatAlmaty(s.admissionClosesAt) })} {t('ds.almaty')}
    </p>
  );
  const participate = admissionOpen && !me?.pseudonymNo && s.role !== 'SELLER' && (
    <Link
      to={`/lots/${s.lotId}/participate`}
      className="flex min-h-btn-lg items-center justify-center rounded-md bg-seal px-6 text-base font-semibold text-white hover:bg-seal-hover"
      data-testid="participate"
    >
      {t('dutch.participate', { amount: formatTiyn(BigInt(depositTiyn)) })}
    </Link>
  );

  // Stage 16 (docs/09 §3.6–3.7): the auction moved for want of a quorum (or by an administrator); an admitted
  // participant may leave with the advance while applications are open. The server checks it again.
  const openPhase = s.status === 'SCHEDULED' || s.status === 'DUTCH';
  const postponedBanner = s.postponed && openPhase && (
    <PostponedBanner postponed={s.postponed} startsAt={s.startsAt} admissionClosesAt={s.admissionClosesAt} admitted={s.admittedCount} quorum={s.quorumMin} />
  );
  const exitWhy =
    me && s.postponed
      ? canExit({
          participationStatus: me.status as Parameters<typeof canExit>[0]['participationStatus'],
          auctionStatus: s.status,
          postponed: true,
          admissionClosesAt: new Date(s.admissionClosesAt),
          now: new Date(now),
          isLeaderOrFixer: me.isLeader,
        })
      : 'NOT_ADMITTED';
  const exitRow =
    me && s.postponed && openPhase && admitted ? (
      exitWhy === null ? (
        <div className="space-y-1.5" data-testid="exit-row">
          <ExitButton
            participationId={me.participationId}
            amountTiyn={depositTiyn}
            className="w-full"
            onDone={() => void api.get<MySnapshot>(`/auctions/${s.auctionId}/snapshot?lang=${currentLang()}`).then(apply)}
          />
          <p className="text-[13px] text-ink-3">{t('pt.advance.refundTerms')}</p>
        </div>
      ) : exitWhy === 'DUTCH_FIX_BINDING' ? (
        <p className="text-[13px] text-ink-3" data-testid="exit-fixer">
          {t('pt.exit.fixer')}
        </p>
      ) : null
    ) : null;

  let body: JSX.Element;
  if (s.status === 'NO_QUORUM') {
    body = (
      <div data-testid="auction-result">
        <Alert tone="gray" title={t('dutch.noQuorumTitle')}>
          <span data-testid="no-quorum">{t('dutch.noQuorumText', { n: s.admittedCount, min: s.quorumMin })}</span>
        </Alert>
      </div>
    );
  } else if (s.status === 'READY') {
    body = (
      <div className="space-y-3" data-testid="dutch-ready">
        <Alert tone="green" title={t('dutch.readyTitle', { n: s.admittedCount, min: s.quorumMin })}>
          {t('dutch.sessionIn')}{' '}
          <b className="tnum" data-testid="session-countdown">
            {clockText(Date.parse(s.startsAt) - now, days)}
          </b>
          <span className="block text-[13px]">
            {formatAlmaty(s.startsAt)} {t('ds.almaty')}
          </span>
        </Alert>
        {s.dutchFixed && <Fixed s={s} />}
      </div>
    );
  } else if (s.dutchFixed) {
    body = (
      <div className="space-y-3">
        {postponedBanner}
        <Fixed s={s} />
        {admissionOpen && <p className="text-sm text-ink-2">{t('dutch.admissionGoesOn', { when: formatAlmaty(s.admissionClosesAt) })}</p>}
        {quorumRow}
        {participate}
        {exitRow}
      </div>
    );
  } else if (s.status === 'DUTCH' && price && s.dutch) {
    const span = s.basePriceTenge - s.startPriceTenge;
    const pos = span > 0 ? Math.min(1, Math.max(0, (s.basePriceTenge - price.priceTenge) / span)) : 1;
    body = (
      <div className="space-y-4">
        {postponedBanner}
        <div>
          <div className="text-sm font-medium text-ink-2">{t('dutch.priceNow')}</div>
          <div className="mt-1 text-[40px] font-semibold leading-[48px] tracking-[-0.02em] text-ink md:text-[56px] md:leading-[60px]" data-testid="dutch-price" data-price={price.priceTenge}>
            <Money tenge={price.priceTenge} />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <Badge tone="seal" icon="activity">
              <span data-testid="dutch-discount">{t('dutch.discount', { pct: pctText(price.discountBp) })}</span>
            </Badge>
            <span className="tnum text-ink-3" data-testid="dutch-level">
              {t('dutch.level', { level: price.level, steps: s.dutch.steps })}
            </span>
          </div>
        </div>
        <div aria-hidden className="space-y-1.5">
          <div className="relative h-2 rounded-full bg-well">
            <div className="absolute inset-y-0 left-0 rounded-full bg-seal transition-[width] duration-pop" style={{ width: `${pos * 100}%` }} />
            <div className="absolute -top-1 h-4 w-1 rounded bg-ink" style={{ left: `calc(${pos * 100}% - 2px)` }} />
          </div>
          <div className="tnum flex justify-between text-[12px] text-ink-3">
            <span>
              {t('dutch.basePrice')} <Money tenge={s.basePriceTenge} />
            </span>
            <span>
              {t('dutch.minPrice')} <Money tenge={s.startPriceTenge} />
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-paper px-4 py-3" role="timer">
          {price.nextDropAt ? (
            <>
              <span className="text-sm text-ink-2">{t('dutch.nextDrop')}</span>
              <span className="tnum text-xl font-semibold text-ink" data-testid="dutch-next-drop">
                {clockText(price.nextDropAt.getTime() - now, days)}
              </span>
            </>
          ) : s.dutch.frozen ? (
            // Postponed: the descent waits at this level until the new stop of applications.
            <span className="text-sm text-ink-2" data-testid="dutch-held">
              {t('pt.postponed.priceHeld', { price: formatTenge(BigInt(price.priceTenge)) })}
            </span>
          ) : (
            <span className="text-sm text-ink-2">{t('dutch.lastLevel')}</span>
          )}
        </div>
        {admissionRow}
        {quorumRow}
        {admitted ? (
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white p-3 shadow-[0_-4px_16px_rgba(18,26,43,.08)] md:static md:z-auto md:border-0 md:bg-transparent md:p-0 md:shadow-none">
            <Button size="lg" className="w-full md:min-h-16 md:text-lg" onClick={openFix} data-testid="dutch-fix-button">
              {t('dutch.fixButton', { amount: formatTenge(BigInt(price.priceTenge)) })}
            </Button>
          </div>
        ) : null}
        {exitRow}
        {admitted ? (
          // Room for the button fixed at the bottom of a phone screen.
          <div aria-hidden className="h-16 md:hidden" />
        ) : participate ? (
          participate
        ) : (
          <p className="rounded-xl bg-paper px-4 py-3 text-sm text-ink-2" data-testid="cannot-fix">
            {t(s.role === 'SELLER' ? 'dutch.sellerView' : 'dutch.notAdmitted')}
          </p>
        )}
        {err && !pending && (
          <Alert tone="red">
            <span data-testid="fix-error">{err}</span>
          </Alert>
        )}
      </div>
    );
  } else {
    // SCHEDULED: the descent (or, without it, the session) is ahead.
    const dutchAhead = !!s.dutch && Date.parse(s.dutch.startsAt) > now;
    const target = dutchAhead && s.dutch ? s.dutch.startsAt : s.startsAt;
    body = (
      <div className="space-y-4">
        {postponedBanner}
        <div>
          <div className="text-sm font-medium text-ink-2">{t(s.dutch ? 'dutch.basePrice' : 'auction.page.startPrice')}</div>
          <div className="mt-1 text-[40px] font-semibold leading-[48px] tracking-[-0.02em] text-ink md:text-[56px] md:leading-[60px]" data-testid="dutch-price">
            <Money tenge={s.dutch ? s.basePriceTenge : s.startPriceTenge} />
          </div>
          {s.dutch && (
            <div className="mt-1 text-sm text-ink-3">
              {t('dutch.minPrice')} <Money tenge={s.startPriceTenge} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-paper px-4 py-3" role="timer">
          <span className="text-sm text-ink-2">{t(dutchAhead ? 'dutch.startsIn' : 'auction.page.startsIn')}</span>
          <span className="tnum text-xl font-semibold text-ink" data-testid="dutch-starts-in">
            {clockText(Date.parse(target) - now, days)}
          </span>
        </div>
        {dutchAhead && s.dutch && <p className="text-sm text-ink-2">{t('dutch.startsAt', { when: `${formatAlmaty(s.dutch.startsAt)} ${t('ds.almaty')}` })}</p>}
        {admissionRow}
        {quorumRow}
        {participate}
        {exitRow}
      </div>
    );
  }

  return (
    <>
      <section className={cx('rounded-2xl border bg-white p-5 md:p-7', s.status === 'DUTCH' && !s.dutchFixed ? 'border-seal' : 'border-line')} data-testid="dutch-panel" data-phase={s.status}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-h4 text-ink">
            <Icon name={s.status === 'NO_QUORUM' ? 'ban' : s.status === 'READY' ? 'users' : 'activity'} size={18} />
            {t(s.dutch && (s.status === 'DUTCH' || s.status === 'SCHEDULED') ? 'dutch.badge' : `lots.auctionStatus.${s.status}`)}
          </h2>
          {s.status !== 'NO_QUORUM' && (
            <span className="text-[13px] text-ink-3">
              {t('lots.page.start')}: {formatAlmaty(s.startsAt)}
            </span>
          )}
        </div>
        {body}
        {me?.pseudonymNo ? (
          <p className="mt-4 text-[13px] text-ink-3">
            <b className="font-semibold text-ink-2">{t('auction.page.yourName', { name: t('wallet.participate.pseudonym', { n: me.pseudonymNo }) })}</b>
          </p>
        ) : null}
      </section>

      <Modal open={!!pending} title={t('dutch.fixTitle')} onClose={() => !busy && setPending(null)}>
        {pending && (
          <div className="space-y-4">
            {pending.changed && (
              <Alert tone="yellow">
                <span data-testid="fix-price-changed">{t('dutch.priceChanged', { amount: formatTenge(BigInt(pending.amount)) })}</span>
              </Alert>
            )}
            <div className="text-3xl font-bold" data-testid="fix-amount">
              <Money tenge={pending.amount} />
            </div>
            <p className="text-sm text-ink-2" data-testid="fix-obligation">
              {t('dutch.fixText', { amount: formatTenge(BigInt(pending.amount)) })}
            </p>
            {err && <Alert tone="red">{err}</Alert>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => setPending(null)}>
                {t('common.cancel')}
              </Button>
              <Button loading={busy} onClick={() => void confirmFix()} data-testid="confirm-fix">
                {t('dutch.fixConfirm', { amount: formatTenge(BigInt(pending.amount)) })}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

/** «Цена зафиксирована: P ₸ — Участник N» (to the fixer: «Вы лидер»), the session and the next bid. */
function Fixed({ s }: { s: MySnapshot }) {
  const { t } = useTranslation();
  if (!s.dutchFixed) return null;
  const mine = !!s.me?.isLeader;
  return (
    <div className="space-y-2" data-testid="dutch-fixed">
      <div className="text-sm font-medium text-ink-2">{t('dutch.fixedTitle')}</div>
      <div className="text-[32px] font-semibold leading-10 tracking-[-0.02em] text-ink md:text-[44px] md:leading-[52px]" data-testid="dutch-fixed-price">
        <Money tenge={s.dutchFixed.priceTenge} />
      </div>
      {mine ? (
        <Badge tone="green" icon="trophy">
          <span data-testid="dutch-you-lead">{t('dutch.youLead')}</span>
        </Badge>
      ) : s.leaderNo ? (
        <p className="text-sm text-ink-2" data-testid="dutch-fixed-by">
          {t('dutch.fixedBy', { amount: formatTenge(BigInt(s.dutchFixed.priceTenge)), name: t('wallet.participate.pseudonym', { n: s.leaderNo }) })}
        </p>
      ) : null}
      <p className="text-sm text-ink-2">
        {t('dutch.sessionAt', { when: `${formatAlmaty(s.startsAt)} ${t('ds.almaty')}`, next: formatTenge(BigInt(s.nextAmountTenge)) })}
      </p>
    </div>
  );
}
