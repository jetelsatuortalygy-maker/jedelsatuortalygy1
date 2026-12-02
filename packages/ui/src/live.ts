import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import type { Api } from './api';

export type AuctionStatus = 'SCHEDULED' | 'WAIT_FIRST_BID' | 'ACTIVE' | 'PAUSED' | 'FINISHED' | 'UNSOLD' | 'WITHDRAWN';

/** What everybody may see about an auction (mirrors the server's public snapshot). */
export interface AuctionSnapshot {
  auctionId: string;
  lotId: string;
  status: AuctionStatus;
  version: number;
  startsAt: string;
  firstBidDeadlineAt: string;
  endsAt: string | null;
  startPriceTenge: number;
  currentPriceTenge: number | null;
  nextAmountTenge: number;
  bidsCount: number;
  timerSeconds: number;
  pausedReason: string | null;
  serverTime: string;
}

export interface BidView {
  seq: number;
  amountTenge: number;
  pseudonymNo: number;
  acceptedAt: string;
}

export interface MySnapshot extends AuctionSnapshot {
  lotTitle: string;
  role: 'GUEST' | 'BIDDER' | 'SELLER';
  leaderNo: number | null;
  me: { participationId: string; status: string; pseudonymNo: number | null; isLeader: boolean; isWinner: boolean } | null;
  hasProtocol: boolean;
}

interface Envelope {
  eventId: string;
  type: string;
  version: number;
  auctionId: string;
  serverTime: string;
  data: { snapshot: AuctionSnapshot; leaderNo?: number | null; lastBid?: BidView | null };
}

let socket: Socket | null = null;
/**
 * Hosted demo stand: the site host proxies HTTP to the API but not WebSocket upgrades, so the build sets
 * VITE_LIVE_POLLING_ONLY=1 and Socket.IO uses long-polling only (docs/ops/demo-hosting.md).
 */
const pollingOnly = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_LIVE_POLLING_ONLY === '1';
/** One socket per tab; cookies identify the user. */
export function liveSocket(): Socket {
  if (!socket) socket = io({ path: '/socket.io', withCredentials: true, transports: pollingOnly ? ['polling'] : ['websocket', 'polling'] });
  return socket;
}

/** Subscribes to rooms and keeps the subscription across reconnects. */
export function useRooms(rooms: string[], onEvent: (event: string, e: Envelope) => void, onReconnect?: () => void): boolean {
  const [connected, setConnected] = useState(() => liveSocket().connected);
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const reconnect = useRef(onReconnect);
  reconnect.current = onReconnect;
  const key = rooms.join('|');
  useEffect(() => {
    const s = liveSocket();
    const list = key ? key.split('|') : [];
    let first = true;
    const join = () => {
      setConnected(true);
      for (const room of list) s.emit('subscribe', { room });
      if (!first) reconnect.current?.();
      first = false;
    };
    const down = () => setConnected(false);
    const pub = (e: Envelope) => handler.current('auction', e);
    const priv = (e: Envelope) => handler.current('auction.private', e);
    s.on('connect', join);
    s.on('disconnect', down);
    s.on('auction', pub);
    s.on('auction.private', priv);
    if (s.connected) join();
    return () => {
      s.off('connect', join);
      s.off('disconnect', down);
      s.off('auction', pub);
      s.off('auction.private', priv);
      for (const room of list) s.emit('unsubscribe', { room });
    };
  }, [key]);
  return connected;
}

/**
 * Live state of one auction: the snapshot from the server, kept fresh by socket events. A missed version or a
 * reconnect re-reads the snapshot. `skewMs` turns the local clock into server time: serverNow = Date.now() + skewMs.
 */
export function useAuctionLive(api: Api, auctionId: string | undefined, lang: string) {
  const qc = useQueryClient();
  const [skewMs, setSkewMs] = useState(0);
  const [lastBid, setLastBid] = useState<BidView | null>(null);
  const snapKey = ['auction', auctionId, 'snapshot', lang];
  const histKey = ['auction', auctionId, 'history'];

  const snapshot = useQuery({
    queryKey: snapKey,
    enabled: !!auctionId,
    queryFn: async () => {
      const sent = Date.now();
      const s = await api.get<MySnapshot>(`/auctions/${auctionId}/snapshot?lang=${lang}`);
      setSkewMs(Date.parse(s.serverTime) - (sent + Date.now()) / 2);
      return s;
    },
    // Safety net under the sockets: a quiet re-read, faster while bidding is on.
    refetchInterval: (q) => {
      const st = q.state.data?.status;
      return st === 'ACTIVE' || st === 'WAIT_FIRST_BID' ? 5000 : st === 'SCHEDULED' || st === 'PAUSED' ? 10_000 : false;
    },
  });
  const s = snapshot.data;
  const canSeeHistory = !!s && s.role !== 'GUEST';
  const history = useQuery({
    queryKey: histKey,
    enabled: !!auctionId && canSeeHistory,
    queryFn: () => api.get<{ version: number; items: BidView[] }>(`/auctions/${auctionId}/history`),
  });

  const rooms = auctionId ? [`auction:${auctionId}:public`, ...(canSeeHistory ? [`auction:${auctionId}:participants`] : [])] : [];
  const connected = useRooms(
    rooms,
    (event, e) => {
      if (e.auctionId !== auctionId) return;
      const cur = qc.getQueryData<MySnapshot>(snapKey);
      if (!cur) return;
      const priv = event === 'auction.private';
      if (e.version < cur.version || (e.version === cur.version && !priv)) return;
      if (e.version > cur.version + 1) {
        // Something was missed: take the truth from the server.
        void qc.invalidateQueries({ queryKey: ['auction', auctionId] });
        return;
      }
      // The public event carries price and timer; the private one (bidders, seller) adds who leads.
      const leaderNo = priv ? (e.data.leaderNo ?? null) : cur.leaderNo;
      qc.setQueryData<MySnapshot>(snapKey, {
        ...cur,
        ...e.data.snapshot,
        leaderNo,
        me: cur.me && priv ? { ...cur.me, isLeader: leaderNo !== null && leaderNo === cur.me.pseudonymNo } : cur.me,
        hasProtocol: e.data.snapshot.status === 'FINISHED',
      });
      if (priv && e.data.lastBid) {
        const b = e.data.lastBid;
        setLastBid(b);
        qc.setQueryData<{ version: number; items: BidView[] }>(histKey, (h) => (h && !h.items.some((x) => x.seq === b.seq) ? { version: e.version, items: [b, ...h.items] } : h));
      }
      // The end of the auction changes what the user may see (winner, protocol): re-read once.
      if (['FINISHED', 'UNSOLD', 'WITHDRAWN'].includes(e.data.snapshot.status)) void qc.invalidateQueries({ queryKey: ['auction', auctionId] });
    },
    () => void qc.invalidateQueries({ queryKey: ['auction', auctionId] }),
  );

  /** Puts a snapshot received in an error answer (stale version) in place right away. */
  const apply = (fresh: AuctionSnapshot) => {
    const cur = qc.getQueryData<MySnapshot>(snapKey);
    if (cur && fresh.version >= cur.version) qc.setQueryData<MySnapshot>(snapKey, { ...cur, ...fresh });
    void qc.invalidateQueries({ queryKey: ['auction', auctionId] });
  };

  return { snapshot: s, loading: snapshot.isLoading, failed: snapshot.isError, history: history.data?.items ?? [], canSeeHistory, connected, skewMs, lastBid, apply, refetch: () => void qc.invalidateQueries({ queryKey: ['auction', auctionId] }) };
}

/** Milliseconds left until a server moment, re-rendered several times a second. */
export function useMsLeft(target: string | null | undefined, skewMs: number, everyMs = 200): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  if (!target) return 0;
  return Math.max(0, Date.parse(target) - (now + skewMs));
}
