// Load check for the auction (docs/04 этап 5, D11). Runs against a DEMO instance only.
//
//   node infra/load/bids.mjs                       # API on http://localhost:3000, 100 bids, 200 sockets
//   API_URL=http://localhost:3100 BIDS=300 SOCKETS=500 node infra/load/bids.mjs
//   STEADY=40 …                                   # then 40 bids one after another (buyers outbid each other)
//
// What it does: signs in the seeded demo admin and buyers 1–3, takes the first auction before its session that they
// are admitted to and that has its quorum without a fixed price (stage 11: the demo flat on the descent, 5 of 5) — or
// AUCTION_ID —, opens SOCKETS socket connections to its public room, starts the auction, fires BIDS
// simultaneous bids for the same price and version and checks: exactly one bid is accepted, every other request
// gets BID_STALE_VERSION, and every socket receives the new price.
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { io } = require('socket.io-client');

const API_URL = process.env.API_URL ?? 'http://localhost:3000';
const BIDS = Number(process.env.BIDS ?? 100);
const SOCKETS = Number(process.env.SOCKETS ?? 200);
const STEADY = Number(process.env.STEADY ?? 0);
const api = `${API_URL}/api/v1`;

/** Minimal cookie-keeping client with the CSRF header. */
function client() {
  const jar = new Map();
  const call = async (method, path, body, headers = {}) => {
    const csrf = jar.get('jso_csrf') ?? jar.get('jso_admin_csrf') ?? '';
    const res = await fetch(`${api}${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), 'x-csrf-token': csrf, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return { get: (p) => call('GET', p), post: (p, b, h) => call('POST', p, b ?? {}, h) };
}

const fail = (msg) => {
  console.error(`FAIL: ${msg}`);
  process.exit(1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (xs, p) => xs[Math.min(xs.length - 1, Math.floor((xs.length * p) / 100))];

const anon = client();
const accounts = (await anon.get('/demo/accounts')).body;
if (!Array.isArray(accounts)) fail('GET /demo/accounts failed — is the API running in demo mode?');
const idOf = (key) => accounts.find((a) => a.key === key)?.userId ?? fail(`demo account ${key} not found`);

const admin = client();
await admin.post('/demo/login', { userId: idOf('admin1'), admin: true });
const buyers = [];
for (const key of ['buyer1', 'buyer2', 'buyer3']) {
  const c = client();
  await c.post('/demo/login', { userId: idOf(key) });
  buyers.push(c);
}

let auctionId = process.env.AUCTION_ID;
if (!auctionId) {
  const mine = (await buyers[0].get('/me/participations')).body;
  // Before the session (SCHEDULED, the descent, READY); the quorum must be there, or the start cancels the auction.
  for (const p of mine.filter((x) => x.status === 'ADMITTED' && ['SCHEDULED', 'DUTCH', 'READY'].includes(x.auctionStatus))) {
    const s = (await anon.get(`/auctions/${p.auctionId}/snapshot`)).body;
    if (s && s.bidsCount === 0 && s.admittedCount >= s.quorumMin) {
      auctionId = p.auctionId;
      break;
    }
  }
  if (!auctionId) fail('no auction before its session with a quorum of admitted demo buyers (run `pnpm db:seed` on a fresh database)');
}
console.log(`auction ${auctionId}: ${SOCKETS} sockets, ${BIDS} simultaneous bids`);

// 1. Sockets
const seen = new Array(SOCKETS).fill(0);
const sentAt = new Map(); // steady phase: version → when the bid that produced it was sent
const steadyLag = [];
const sockets = await Promise.all(
  Array.from({ length: SOCKETS }, (_, i) =>
    new Promise((resolve, reject) => {
      const s = io(API_URL, { path: '/socket.io', transports: ['websocket'], forceNew: true, reconnection: false });
      s.on('connect', () => s.emit('subscribe', { room: `auction:${auctionId}:public` }, () => resolve(s)));
      s.on('connect_error', reject);
      s.on('auction', (e) => {
        if (e.data.snapshot.bidsCount === 1) seen[i] = Date.now();
        const sent = sentAt.get(e.data.snapshot.version);
        if (sent !== undefined) steadyLag.push(Date.now() - sent);
      });
    }),
  ),
).catch((e) => fail(`sockets: ${e.message}`));
console.log(`sockets connected: ${sockets.length}`);

// 2. Start
const started = await admin.post(`/admin/demo/auctions/${auctionId}/start-soon`, { seconds: 0 });
if (started.status !== 200) fail(`start-soon → ${started.status} ${JSON.stringify(started.body)}`);
let snap;
for (let i = 0; i < 50; i++) {
  snap = (await anon.get(`/auctions/${auctionId}/snapshot`)).body;
  if (snap.status === 'WAIT_FIRST_BID') break;
  await sleep(200);
}
if (snap.status !== 'WAIT_FIRST_BID') fail(`auction did not start: ${snap.status}`);

// 3. Simultaneous bids for one price and one version
const t0 = Date.now();
const results = await Promise.all(
  Array.from({ length: BIDS }, async (_, i) => {
    const sent = Date.now();
    const r = await buyers[i % buyers.length].post(`/auctions/${auctionId}/bids`, { expectedVersion: snap.version, amountTenge: snap.nextAmountTenge }, { 'idempotency-key': `load-${t0}-${i}` });
    return { status: r.status, code: r.body?.code, ms: Date.now() - sent };
  }),
);
const accepted = results.filter((r) => r.status === 201);
const stale = results.filter((r) => r.status === 409 && r.code === 'BID_STALE_VERSION');
const other = results.filter((r) => r.status !== 201 && !(r.status === 409 && r.code === 'BID_STALE_VERSION'));
const lat = results.map((r) => r.ms).sort((a, b) => a - b);

await sleep(1500);
const after = (await anon.get(`/auctions/${auctionId}/snapshot`)).body;
const delivered = seen.filter(Boolean);
const lag = delivered.map((t) => t - t0).sort((a, b) => a - b);

// 4. Steady flow: the buyers outbid each other one bid at a time, every socket keeps watching.
const steady = [];
if (STEADY > 0) {
  let cur = after;
  const leaderIdx = results.findIndex((r) => r.status === 201) % buyers.length;
  let turn = (leaderIdx + 1) % buyers.length;
  for (let i = 0; i < STEADY; i++) {
    const sent = Date.now();
    sentAt.set(cur.version + 1, sent);
    const r = await buyers[turn].post(`/auctions/${auctionId}/bids`, { expectedVersion: cur.version, amountTenge: cur.nextAmountTenge }, { 'idempotency-key': `steady-${t0}-${i}` });
    steady.push({ status: r.status, ms: Date.now() - sent });
    if (r.status !== 201) fail(`steady bid ${i}: ${r.status} ${JSON.stringify(r.body)}`);
    cur = r.body.snapshot;
    turn = (turn + 1) % buyers.length;
  }
  await sleep(1500);
}
for (const s of sockets) s.close();

console.log(`accepted: ${accepted.length}, stale: ${stale.length}, other: ${other.length}`);
console.log(`bid latency ms: p50 ${pct(lat, 50)}, p95 ${pct(lat, 95)}, max ${lat.at(-1)}`);
console.log(`sockets that received the new price: ${delivered.length}/${SOCKETS}` + (lag.length ? `, p95 ${pct(lag, 95)} ms after the burst started` : ''));
console.log(`auction after: bids ${after.bidsCount}, version ${after.version} (was ${snap.version}), price ${after.currentPriceTenge}`);

if (STEADY > 0) {
  const sl = steady.map((r) => r.ms).sort((a, b) => a - b);
  const dl = [...steadyLag].sort((a, b) => a - b);
  console.log(`steady: ${steady.length} bids one after another, latency ms p50 ${pct(sl, 50)}, p95 ${pct(sl, 95)}, max ${sl.at(-1)}`);
  console.log(`steady: price events delivered ${dl.length}/${STEADY * SOCKETS}, p95 ${pct(dl, 95)} ms after the bid was sent`);
  if (dl.length !== STEADY * SOCKETS) fail('not every socket received every steady price');
}
if (accepted.length !== 1) fail(`expected exactly one accepted bid, got ${accepted.length}`);
if (other.length) fail(`unexpected answers: ${JSON.stringify(other.slice(0, 3))}`);
if (after.bidsCount !== 1 || after.version !== snap.version + 1) fail('auction state does not match one accepted bid');
if (delivered.length !== SOCKETS) fail('not every socket received the event');
console.log('OK');
process.exit(0);
