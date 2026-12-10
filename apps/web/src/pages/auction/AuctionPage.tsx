import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, ApiError, Badge, Button, Icon, Modal, Money, PageTitle, Spinner, cx, currentLang, newIdempotencyKey, useAuctionLive, useErrorText, useMsLeft, type AuctionSnapshot, type BidView, type MySnapshot } from '@jso/ui';
import { formatAlmaty, formatTenge } from '@jso/shared';
import { api } from '../../lib/api';
import type { LotCard } from '../../lib/types';
import { NotFoundPage } from '../NotFoundPage';
import { AuctionBadge } from '../lots/parts';
import { DutchPanel, isPreSession } from './DutchPanel';
import { NotaryCard } from '../deals/Settlement';
import { useOperator, useRules } from '../../lib/rules';
import { notaryFilled } from '@jso/shared';

const name = (t: (k: string, o?: Record<string, unknown>) => string, no: number | null | undefined) => (no ? t('wallet.participate.pseudonym', { n: no }) : '—');
const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
};

/** Short beep for the last seconds (no audio files; silent if the browser forbids sound). */
function beep(ctxRef: { current: AudioContext | null }, high: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    ctxRef.current ??= new Ctx();
    const ac = ctxRef.current;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.frequency.value = high ? 1320 : 880;
    gain.gain.setValueAtTime(0.08, ac.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.18);
    osc.connect(gain).connect(ac.destination);
    osc.start();
    osc.stop(ac.currentTime + 0.2);
  } catch {
    /* sound is optional */
  }
}

/** «Экран торгов»: current price, next bid, 50-second timer by server time, leader, depersonalized history. */
export function AuctionPage() {
  const { id } = useParams();
  const { t, i18n } = useTranslation();
  const lot = useQuery({ queryKey: ['lot', id, i18n.language], queryFn: () => api.get<LotCard>(`/lots/${id}?lang=${currentLang()}`), retry: false });
  const auctionId = lot.data?.auction?.id;
  const live = useAuctionLive(api, auctionId, currentLang());
  const s = live.snapshot;

  if (lot.isLoading || (auctionId && live.loading)) return <Spinner className="mx-auto mt-10 h-8 w-8" />;
  if (!lot.data || !auctionId || !s) return <NotFoundPage />;
  return (
    <div className="mx-auto max-w-[1120px] space-y-5">
      <Link to={`/lots/${s.lotId}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-seal hover:underline">
        <Icon name="arrowLeft" size={16} />
        {t('auction.page.backToLot')}
      </Link>
      <PageTitle actions={<AuctionBadge auction={{ ...lot.data.auction!, status: s.status }} />}>{s.lotTitle}</PageTitle>
      {!live.connected && (
        <Alert tone="yellow">
          <span data-testid="reconnecting">{t('auction.page.reconnecting')}</span>
        </Alert>
      )}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] [&>*]:min-w-0">
        <div className="space-y-4">
          {isPreSession(s.status) ? (
            <DutchPanel s={s} skewMs={live.skewMs} apply={live.apply} depositTiyn={lot.data.depositTiyn} lotOpen={lot.data.status === 'PUBLISHED'} />
          ) : (
            <Board s={s} skewMs={live.skewMs} apply={live.apply} />
          )}
        </div>
        <div className="space-y-4">
          <History s={s} items={live.history} canSee={live.canSeeHistory} />
        </div>
      </div>
    </div>
  );
}

function Board({ s, skewMs, apply }: { s: MySnapshot; skewMs: number; apply: (fresh: AuctionSnapshot) => void }) {
  const { t } = useTranslation();
  const errText = useErrorText();
  const live = s.status === 'ACTIVE' || s.status === 'WAIT_FIRST_BID';
  const target = s.status === 'ACTIVE' ? s.endsAt : s.status === 'WAIT_FIRST_BID' ? s.firstBidDeadlineAt : s.status === 'SCHEDULED' ? s.startsAt : null;
  const msLeft = useMsLeft(target, skewMs);
  const secondsLeft = Math.ceil(msLeft / 1000);
  const hot = s.status === 'ACTIVE' && msLeft > 0 && secondsLeft <= 10;

  // Sound for the last 10 seconds.
  const [sound, setSound] = useState(true);
  const audio = useRef<AudioContext | null>(null);
  const lastBeep = useRef(0);
  useEffect(() => {
    if (!hot || !sound || lastBeep.current === secondsLeft) return;
    lastBeep.current = secondsLeft;
    beep(audio, secondsLeft <= 3);
  }, [hot, sound, secondsLeft]);

  // Confirmation of the exact amount. `pending` remembers what the buyer saw when the dialog opened.
  const [pending, setPending] = useState<{ version: number; amount: number; key: string } | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The price moved while the dialog was open: the old confirmation is void.
  useEffect(() => {
    if (pending && pending.version !== s.version && !busy) {
      setPending(null);
      if (s.status === 'ACTIVE' || s.status === 'WAIT_FIRST_BID') setStale(true);
    }
  }, [pending, s.version, s.status, busy]);
  useEffect(() => {
    if (!live) setStale(false);
  }, [live]);

  const open = () => {
    setErr(null);
    setStale(false);
    setPending({ version: s.version, amount: s.nextAmountTenge, key: newIdempotencyKey() });
  };
  async function confirm() {
    if (!pending) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.post<{ snapshot: AuctionSnapshot }>(`/auctions/${s.auctionId}/bids`, { expectedVersion: pending.version, amountTenge: pending.amount }, pending.key);
      apply(r.snapshot);
      setPending(null);
    } catch (e) {
      const fresh = e instanceof ApiError ? (e.details as { snapshot?: AuctionSnapshot } | undefined)?.snapshot : undefined;
      if (fresh) apply(fresh);
      if (e instanceof ApiError && (e.code === 'BID_STALE_VERSION' || e.code === 'BID_AMOUNT_MISMATCH')) {
        setPending(null);
        setStale(true);
      } else if (e instanceof ApiError) {
        setPending(null);
        setErr(errText(e));
      } else {
        // Network trouble: the same key may be sent again safely.
        setErr(errText(e));
      }
    } finally {
      setBusy(false);
    }
  }

  const me = s.me;
  const admitted = me?.status === 'ADMITTED';
  const canBid = live && admitted && !me?.isLeader && msLeft > 0;
  const price = s.currentPriceTenge ?? s.startPriceTenge;

  const ratio = s.status === 'ACTIVE' ? Math.max(0, Math.min(1, msLeft / (s.timerSeconds * 1000))) : 1;
  // A price fixed on the descent starts the session ACTIVE with the whole first-bid window ahead (docs/08 §3.4).
  const longWindow = s.status === 'ACTIVE' && msLeft > s.timerSeconds * 1000;
  const timerLabel = t(longWindow ? 'dutch.windowLeft' : s.status === 'ACTIVE' ? 'auction.page.timeLeft' : s.status === 'WAIT_FIRST_BID' ? 'auction.page.firstBidLeft' : 'auction.page.startsIn');
  const timerText = s.status === 'ACTIVE' && !longWindow ? String(secondsLeft) : clock(msLeft);
  const timerUnit = s.status === 'ACTIVE' && !longWindow;
  return (
    <>
      <section
        className={cx(
          'overflow-hidden rounded-2xl border bg-white',
          hot ? 'border-bad outline outline-1 outline-bad' : s.status === 'PAUSED' ? 'border-warn-line' : 'border-line',
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 p-5 md:p-7">
          <div className="min-w-0">
            <div className="text-sm font-medium text-ink-2">{t(s.status === 'FINISHED' ? 'auction.page.finalPrice' : s.currentPriceTenge === null ? 'auction.page.startPrice' : 'auction.page.currentPrice')}</div>
            <div className="mt-1 text-[40px] font-semibold leading-[48px] tracking-[-0.02em] text-ink md:text-[64px] md:leading-[68px]" data-testid="auction-price">
              <Money tenge={price} />
            </div>
            <div className="tnum mt-1 text-sm text-ink-3" data-testid="auction-bids-count">
              {t('auction.page.bidsCount', { n: s.bidsCount })}
            </div>
          </div>
          {target && s.status !== 'PAUSED' && (
            <div className="flex w-full items-center gap-4 md:w-auto md:flex-col md:items-end md:gap-1.5" role="timer">
              <div className="hidden md:block">
                <TimerRing ratio={ratio} hot={hot} text={timerText} unit={timerUnit ? t('auction.page.seconds') : undefined} testSeconds={secondsLeft} />
              </div>
              <div className="flex w-full flex-col gap-1.5 md:hidden">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm text-ink-2">{timerLabel}</span>
                  <span className={cx('tnum text-[28px] font-semibold leading-9', hot ? 'text-bad' : 'text-ink')}>
                    {timerText}
                    {timerUnit && <span className="ml-1 text-base font-medium text-ink-3">{t('auction.page.seconds')}</span>}
                  </span>
                </div>
                {s.status === 'ACTIVE' && (
                  <div className="h-2 overflow-hidden rounded-full bg-well">
                    <div className={cx('h-full rounded-full transition-[width] duration-pop ease-linear', hot ? 'bg-bad' : 'bg-seal')} style={{ width: `${ratio * 100}%` }} />
                  </div>
                )}
              </div>
              <div className="hidden text-sm text-ink-2 md:block">{timerLabel}</div>
            </div>
          )}
        </div>
        {hot && (
          <p className="flex items-center gap-2 bg-bad-bg px-5 py-2.5 text-sm font-semibold text-bad md:px-7" data-testid="last-seconds">
            <Icon name="triangle" />
            {t('auction.page.lastSeconds')}
          </p>
        )}

        <div className="space-y-4 px-5 pb-5 md:px-7 md:pb-7">
          {s.status === 'ACTIVE' && s.role !== 'GUEST' && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="leader-state">
              {me?.isLeader ? (
                <Badge tone="green" icon="trophy">
                  <span data-testid="you-lead">{t('auction.page.youLead')}</span>
                </Badge>
              ) : admitted ? (
                <Badge tone="red">
                  <span data-testid="outbid">{t('auction.page.outbid')}</span>
                </Badge>
              ) : null}
              <span className="text-sm text-ink-2" data-testid="leader-name">
                {t('auction.page.leader', { name: name(t, s.leaderNo) })}
              </span>
            </div>
          )}

          {s.status === 'SCHEDULED' && <p className="text-[15px] text-ink-2">{t('auction.page.notStarted')}</p>}
          {s.status === 'WAIT_FIRST_BID' && <p className="text-[15px] text-ink-2">{t('auction.page.waitingFirst')}</p>}
          {s.status === 'PAUSED' && (
            <Alert tone="yellow" title={t('auction.page.paused')}>
              <span data-testid="paused">{s.pausedReason ? t('auction.page.pausedReason', { reason: s.pausedReason }) : ''}</span>
              <div className="mt-1">{t('auction.page.pausedHint')}</div>
            </Alert>
          )}
          {s.status === 'FINISHED' && (
            <div data-testid="auction-result">
              <Alert tone={me?.isWinner ? 'green' : 'gray'} title={t('auction.page.finished')}>
                {me?.isWinner ? t('auction.page.youWon') : me?.status === 'HELD_RUNNER_UP' ? t('auction.page.youRunnerUp') : me?.status === 'REFUNDED' ? t('auction.page.youLost') : ''}
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                  {s.hasProtocol && s.role !== 'GUEST' && (
                    <Link to={`/lots/${s.lotId}/protocol`} className="font-medium text-seal underline" data-testid="protocol-link">
                      {t('auction.page.protocol')}
                    </Link>
                  )}
                  {(me?.isWinner || s.role === 'SELLER') && (
                    <Link to="/cabinet/deals" className="font-medium text-seal underline" data-testid="deals-link">
                      {t('common.nav.deals')}
                    </Link>
                  )}
                </div>
              </Alert>
              {/* Stage 16 (docs/09 §3.6): the winner sees the notary and the term at once. */}
              {me?.isWinner && <WinnerNotary />}
            </div>
          )}
          {s.status === 'UNSOLD' && (
            <div data-testid="auction-result">
              <Alert tone="gray">{t('auction.page.unsold')}</Alert>
            </div>
          )}
          {s.status === 'WITHDRAWN' && (
            <div data-testid="auction-result">
              <Alert tone="red">{t('auction.page.withdrawn')}</Alert>
            </div>
          )}

          {live && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 shadow-[inset_0_1px_0_#121A2B,inset_0_-1px_0_rgba(18,26,43,.07)]">
                <span className="text-sm text-ink-2">{t('auction.page.nextBid')}</span>
                <span className="text-xl font-semibold" data-testid="next-amount">
                  <Money tenge={s.nextAmountTenge} />
                </span>
              </div>
              {stale && (
                <Alert tone="yellow" title={t('auction.page.staleTitle')}>
                  <span data-testid="stale-notice">{t('auction.page.staleText', { price: formatTenge(BigInt(price)), next: formatTenge(BigInt(s.nextAmountTenge)) })}</span>
                </Alert>
              )}
              {err && !pending && (
                <Alert tone="red">
                  <span data-testid="bid-error">{err}</span>
                </Alert>
              )}
              {admitted ? (
                <>
                  <Button size="lg" className="w-full md:min-h-16 md:text-lg" disabled={!canBid} onClick={open} data-testid="bid-button">
                    {t(s.bidsCount === 0 ? 'auction.page.firstBidButton' : 'auction.page.bidButton', { amount: formatTenge(BigInt(s.nextAmountTenge)) })}
                  </Button>
                  {me?.isLeader && <p className="text-center text-[13px] text-ink-3">{t('auction.page.youLead')}</p>}
                </>
              ) : (
                <p className="rounded-xl bg-paper px-4 py-3 text-sm text-ink-2" data-testid="cannot-bid">
                  {t(s.role === 'SELLER' ? 'auction.page.sellerView' : me ? 'auction.page.notAdmitted' : 'auction.page.guestHint')}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 bg-paper px-5 py-3 text-[13px] leading-[18px] text-ink-3 shadow-[inset_0_1px_0_rgba(18,26,43,.07)] md:px-7">
          <span>
            {me?.pseudonymNo ? <b className="font-semibold text-ink-2">{t('auction.page.yourName', { name: name(t, me.pseudonymNo) })}</b> : ''}
            {me?.pseudonymNo ? ' · ' : ''}
            {t('auction.page.rules', { step: 3, timer: s.timerSeconds })}
            {s.status === 'SCHEDULED' && ` · ${formatAlmaty(s.startsAt)} ${t('ds.almaty')}`}
          </span>
          <button type="button" className="min-h-8 font-medium text-seal hover:underline" onClick={() => setSound((v) => !v)} data-testid="sound-toggle">
            {t(sound ? 'auction.page.soundOn' : 'auction.page.soundOff')}
          </button>
        </div>
      </section>

      <Modal open={!!pending} title={t('auction.page.confirmTitle')} onClose={() => !busy && setPending(null)}>
        {pending && (
          <div className="space-y-4">
            <div className="text-3xl font-bold" data-testid="confirm-amount">
              <Money tenge={pending.amount} />
            </div>
            <p className="text-sm text-slate-700">{t('auction.page.confirmText', { amount: formatTenge(BigInt(pending.amount)) })}</p>
            {err && <Alert tone="red">{err}</Alert>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => setPending(null)}>
                {t('common.cancel')}
              </Button>
              <Button loading={busy} onClick={() => void confirm()} data-testid="confirm-bid">
                {t('auction.page.confirmYes', { amount: formatTenge(BigInt(pending.amount)) })}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function History({ s, items, canSee }: { s: MySnapshot; items: BidView[]; canSee: boolean }) {
  const { t } = useTranslation();
  return (
    <section className="rounded-2xl bg-white p-5 shadow-line md:p-6">
      <h2 className="mb-3 text-h4 text-ink">{t('auction.page.history')}</h2>
      {!canSee ? (
        <p className="text-sm text-slate-500" data-testid="history-hidden">
          {t('auction.page.historyGuest')}
        </p>
      ) : items.length === 0 ? (
        <p className="text-sm text-slate-500">{t('auction.page.noBids')}</p>
      ) : (
        <ul className="divide-y divide-[rgba(18,26,43,.07)] shadow-[inset_0_1px_0_#121A2B]" data-testid="history">
          {items.map((b) => (
            <li key={b.seq} className="flex items-center justify-between gap-2 py-2.5 text-sm" data-testid="history-row">
              <span className="min-w-0">
                <span className="font-medium">{name(t, b.pseudonymNo)}</span>
                {s.me?.pseudonymNo === b.pseudonymNo && <span className="ml-1 text-xs text-brand-700">({t('auction.page.you')})</span>}
                {b.kind === 'DUTCH' && (
                  <span className="ml-1.5 align-middle">
                    <Badge tone="seal" icon="activity">
                      <span data-testid="history-dutch">{t('dutch.historyFix')}</span>
                    </Badge>
                  </span>
                )}
                <span className="block text-xs text-slate-400">{formatAlmaty(b.acceptedAt, true)}</span>
              </span>
              <Money tenge={b.amountTenge} className="font-semibold" />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Timer ring 144 (r=44 on a 112 grid, stroke 8): seal until 11 s, danger from 10 s, no pulsing. */
function TimerRing({ ratio, hot, text, unit, testSeconds }: { ratio: number; hot: boolean; text: string; unit?: string; testSeconds: number }) {
  const c = 2 * Math.PI * 44;
  return (
    <div className="relative h-36 w-36">
      <svg viewBox="0 0 112 112" className="h-36 w-36 -rotate-90" aria-hidden>
        <circle cx="56" cy="56" r="44" fill="none" stroke="#EEF1F4" strokeWidth="8" />
        <circle
          cx="56"
          cy="56"
          r="44"
          fill="none"
          stroke={hot ? '#A8321F' : '#1E4A9C'}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - ratio)}
          className="transition-[stroke-dashoffset] duration-pop ease-linear"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={cx('tnum font-semibold leading-none', unit ? 'text-[40px]' : 'text-[22px]', hot ? 'text-bad' : 'text-ink')} data-testid="auction-timer" data-seconds={testSeconds}>
          {text}
        </span>
        {unit && <span className="mt-1 text-xs font-medium text-ink-3">{unit}</span>}
      </div>
    </div>
  );
}

/** «Вы победили»: the default notary from the operator settings and the term of the deal (docs/09 §3.6). */
function WinnerNotary() {
  const op = useOperator().data;
  const rules = useRules().data;
  if (!op || !rules) return null;
  const n = op.notary;
  const notary = notaryFilled(n) ? { name: n.name, address: n.address, phone: n.phone ?? '', hours: n.hours ?? '', mapUrl: n.mapUrl ?? '', note: n.note ?? '' } : null;
  return (
    <div className="mt-3">
      <NotaryCard notary={notary} days={rules.deadlines.notaryDays} />
    </div>
  );
}
