import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Alert, ApiError, Badge, Button, Card, Modal, Money, PageTitle, Spinner, cx, currentLang, newIdempotencyKey, useAuctionLive, useErrorText, useMsLeft, type AuctionSnapshot, type MySnapshot } from '@jso/ui';
import { formatAlmaty, formatTenge } from '@jso/shared';
import { api } from '../../lib/api';
import type { LotCard } from '../../lib/types';
import { NotFoundPage } from '../NotFoundPage';
import { AuctionBadge } from '../lots/parts';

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
    <div className="mx-auto max-w-5xl space-y-4">
      <Link to={`/lots/${s.lotId}`} className="text-sm text-brand-700">
        ← {t('auction.page.backToLot')}
      </Link>
      <PageTitle actions={<AuctionBadge auction={{ ...lot.data.auction!, status: s.status }} />}>{s.lotTitle}</PageTitle>
      {!live.connected && (
        <Alert tone="yellow">
          <span data-testid="reconnecting">{t('auction.page.reconnecting')}</span>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-5 [&>*]:min-w-0">
        <div className="space-y-4 lg:col-span-3">
          <Board s={s} skewMs={live.skewMs} apply={live.apply} />
        </div>
        <div className="space-y-4 lg:col-span-2">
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

  return (
    <>
      <Card className={cx(hot && 'ring-2 ring-red-400')}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-sm text-slate-500">{t(s.status === 'FINISHED' ? 'auction.page.finalPrice' : s.currentPriceTenge === null ? 'auction.page.startPrice' : 'auction.page.currentPrice')}</div>
            <div className="text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl" data-testid="auction-price">
              <Money tenge={price} />
            </div>
            <div className="mt-1 text-sm text-slate-500" data-testid="auction-bids-count">
              {t('auction.page.bidsCount', { n: s.bidsCount })}
            </div>
          </div>
          {target && s.status !== 'PAUSED' && (
            <div className="text-right">
              <div className="text-sm text-slate-500">{t(s.status === 'ACTIVE' ? 'auction.page.timeLeft' : s.status === 'WAIT_FIRST_BID' ? 'auction.page.firstBidLeft' : 'auction.page.startsIn')}</div>
              <div className={cx('font-mono text-4xl font-bold tabular-nums sm:text-5xl', hot ? 'animate-pulse text-red-600' : 'text-slate-900')} data-testid="auction-timer" data-seconds={secondsLeft}>
                {s.status === 'ACTIVE' ? secondsLeft : clock(msLeft)}
                {s.status === 'ACTIVE' && <span className="ml-1 text-xl font-medium text-slate-400">{t('auction.page.seconds')}</span>}
              </div>
              {s.status === 'ACTIVE' && (
                <div className="mt-1 h-1.5 w-40 overflow-hidden rounded bg-slate-100 sm:w-48">
                  <div className={cx('h-full', hot ? 'bg-red-500' : 'bg-brand-500')} style={{ width: `${Math.min(100, (msLeft / (s.timerSeconds * 1000)) * 100)}%` }} />
                </div>
              )}
            </div>
          )}
        </div>
        {hot && (
          <p className="mt-2 text-sm font-semibold text-red-600" data-testid="last-seconds">
            {t('auction.page.lastSeconds')}
          </p>
        )}

        {s.status === 'ACTIVE' && s.role !== 'GUEST' && (
          <div className="mt-4" data-testid="leader-state">
            {me?.isLeader ? (
              <Badge tone="green" className="px-3 py-1 text-sm">
                <span data-testid="you-lead">{t('auction.page.youLead')}</span>
              </Badge>
            ) : admitted ? (
              <Badge tone="red" className="px-3 py-1 text-sm">
                <span data-testid="outbid">{t('auction.page.outbid')}</span>
              </Badge>
            ) : null}
            <span className="ml-2 text-sm text-slate-600" data-testid="leader-name">
              {t('auction.page.leader', { name: name(t, s.leaderNo) })}
            </span>
          </div>
        )}

        {s.status === 'SCHEDULED' && <p className="mt-4 text-sm text-slate-600">{t('auction.page.notStarted')}</p>}
        {s.status === 'WAIT_FIRST_BID' && <p className="mt-4 text-sm text-slate-600">{t('auction.page.waitingFirst')}</p>}
        {s.status === 'PAUSED' && (
          <div className="mt-4">
            <Alert tone="yellow" title={t('auction.page.paused')}>
              <span data-testid="paused">{s.pausedReason ? t('auction.page.pausedReason', { reason: s.pausedReason }) : ''}</span>
              <div className="mt-1">{t('auction.page.pausedHint')}</div>
            </Alert>
          </div>
        )}
        {s.status === 'FINISHED' && (
          <div className="mt-4" data-testid="auction-result">
            <Alert tone={me?.isWinner ? 'green' : 'gray'} title={t('auction.page.finished')}>
              {me?.isWinner ? t('auction.page.youWon') : me?.status === 'HELD_RUNNER_UP' ? t('auction.page.youRunnerUp') : me?.status === 'REFUNDED' ? t('auction.page.youLost') : ''}
              {s.hasProtocol && s.role !== 'GUEST' && (
                <div className="mt-2">
                  <Link to={`/lots/${s.lotId}/protocol`} className="font-medium underline" data-testid="protocol-link">
                    {t('auction.page.protocol')}
                  </Link>
                </div>
              )}
              {(me?.isWinner || s.role === 'SELLER') && (
                <div className="mt-2">
                  <Link to="/cabinet/deals" className="font-medium underline" data-testid="deals-link">
                    {t('common.nav.deals')}
                  </Link>
                </div>
              )}
            </Alert>
          </div>
        )}
        {s.status === 'UNSOLD' && (
          <div className="mt-4" data-testid="auction-result">
            <Alert tone="gray">{t('auction.page.unsold')}</Alert>
          </div>
        )}
        {s.status === 'WITHDRAWN' && (
          <div className="mt-4" data-testid="auction-result">
            <Alert tone="red">{t('auction.page.withdrawn')}</Alert>
          </div>
        )}

        {live && (
          <div className="mt-5 border-t border-slate-100 pt-4">
            <div className="text-sm text-slate-500">{t('auction.page.nextBid')}</div>
            <div className="text-2xl font-semibold" data-testid="next-amount">
              <Money tenge={s.nextAmountTenge} />
            </div>
            {stale && (
              <div className="mt-3">
                <Alert tone="yellow" title={t('auction.page.staleTitle')}>
                  <span data-testid="stale-notice">{t('auction.page.staleText', { price: formatTenge(BigInt(price)), next: formatTenge(BigInt(s.nextAmountTenge)) })}</span>
                </Alert>
              </div>
            )}
            {err && !pending && (
              <div className="mt-3">
                <Alert tone="red">
                  <span data-testid="bid-error">{err}</span>
                </Alert>
              </div>
            )}
            {admitted ? (
              <Button className="mt-3 w-full py-3 text-base sm:w-auto" disabled={!canBid} onClick={open} data-testid="bid-button">
                {t(s.bidsCount === 0 ? 'auction.page.firstBidButton' : 'auction.page.bidButton', { amount: formatTenge(BigInt(s.nextAmountTenge)) })}
              </Button>
            ) : (
              <p className="mt-3 text-sm text-slate-600" data-testid="cannot-bid">
                {t(s.role === 'SELLER' ? 'auction.page.sellerView' : me ? 'auction.page.notAdmitted' : 'auction.page.guestHint')}
              </p>
            )}
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            {me?.pseudonymNo ? t('auction.page.yourName', { name: name(t, me.pseudonymNo) }) : ''}
            {me?.pseudonymNo ? ' · ' : ''}
            {t('auction.page.rules', { step: 3, timer: s.timerSeconds })}
          </span>
          <button type="button" className="underline" onClick={() => setSound((v) => !v)} data-testid="sound-toggle">
            {t(sound ? 'auction.page.soundOn' : 'auction.page.soundOff')}
          </button>
        </div>
        {s.status === 'SCHEDULED' && <p className="mt-1 text-xs text-slate-400">{formatAlmaty(s.startsAt)}</p>}
      </Card>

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

function History({ s, items, canSee }: { s: MySnapshot; items: Array<{ seq: number; amountTenge: number; pseudonymNo: number; acceptedAt: string }>; canSee: boolean }) {
  const { t } = useTranslation();
  return (
    <Card>
      <h2 className="mb-2 font-semibold">{t('auction.page.history')}</h2>
      {!canSee ? (
        <p className="text-sm text-slate-500" data-testid="history-hidden">
          {t('auction.page.historyGuest')}
        </p>
      ) : items.length === 0 ? (
        <p className="text-sm text-slate-500">{t('auction.page.noBids')}</p>
      ) : (
        <ul className="divide-y divide-slate-100" data-testid="history">
          {items.map((b) => (
            <li key={b.seq} className="flex items-center justify-between gap-2 py-2 text-sm" data-testid="history-row">
              <span className="min-w-0">
                <span className="font-medium">{name(t, b.pseudonymNo)}</span>
                {s.me?.pseudonymNo === b.pseudonymNo && <span className="ml-1 text-xs text-brand-700">({t('auction.page.you')})</span>}
                <span className="block text-xs text-slate-400">{formatAlmaty(b.acceptedAt, true)}</span>
              </span>
              <Money tenge={b.amountTenge} className="font-semibold" />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
