// Developer fingerprint and dev-to-dev links.
//
// A developer who hides behind a new wallet for every launch usually keeps three habits:
//   1. the same camouflage chain before the launch (throwaway wallets used once, same amount pattern),
//   2. the same source of funds at the top of that chain,
//   3. the same destination for the money after the launch.
// Each analyzed token gets a fingerprint with these three traces. Fingerprints are kept in Redis and indexed,
// so every new investigation is compared with every token analyzed before. Each link carries its transactions.
// A shared trace is a lead, not proof that the same person controls both wallets.
import { ApiError } from './rpc.js';
import { isAddress, firstTxs, firstFunding, history, accountKinds, ages, tokenMeta, parseMany } from './core.js';
import { mapLimit } from './rpc.js';
import { labelOf } from './constants.js';
import { redisPipeline, cacheGet, cacheSet } from './cache.js';

const V = 4;
const MAX_HOPS = 14;
const HOP_TX = 50;          // a throwaway hop: at most 50 transactions…
const HOP_LIFE = 3600;      // …all within one hour (first to last transaction)
const CASHOUT_MIN = 0.5;    // SOL
const BUSY = 100;           // transactions per day above which an address behaves like a service
const K = (s) => `mf:dl:${s}`;
const mem = new Map();      // fingerprints when Redis is not configured (lost at restart)

const fr = (n) => String(n).replace('.', ',');
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '');
const rateOf = (ag) => {
  if (!ag) return null;
  if (ag.exact) { const days = Math.max(1, (Date.now() / 1000 - ag.time) / 86400); return ag.count / days; }
  if (ag.before) { const days = Math.max(1 / 24, (Date.now() / 1000 - ag.before) / 86400); return (ag.count || 1000) / days; }
  return null;
};
const activity = (ag) => (ag ? { count: ag.count || null, exact: !!ag.exact, since: ag.exact ? ag.time : ag.before || null, perDay: rateOf(ag) != null ? Math.round(rateOf(ag) * 10) / 10 : null } : null);

// ---------- fingerprint ----------
async function creation(P, mint) {
  const f = await firstTxs(P, mint, 10);
  const ct = (f.items || []).find((t) => (t.createdMints || []).some((c) => c.mint === mint));
  return ct ? { dev: ct.feePayer, sig: ct.signature, time: ct.time, launchpad: ct.launchpad || null } : null;
}

// Funding chain above the dev, through throwaway wallets, up to the first wallet that is not one (the source).
async function chainUp(P, dev) {
  const hops = [], seen = new Set([dev]);
  let cur = dev, source = null, stop = 'limit';
  for (let i = 0; i < MAX_HOPS; i++) {
    const ff = await firstFunding(P, cur);
    const g = ff && ff.funding;
    if (!g) { stop = ff && ff.method === 'unavailable' ? 'unavailable' : 'none'; break; }
    const step = { wallet: cur, funder: g.from, amount: g.amount, asset: g.asset, time: g.time, sig: g.sig };
    hops.push(step);
    const label = g.label || labelOf(g.from);
    if (label) { source = { addr: g.from, label: label.name, kind: label.kind, amount: g.amount, time: g.time, sig: g.sig }; stop = 'label'; break; }
    if (seen.has(g.from)) { stop = 'loop'; break; }
    let ag = ((await ages(P, [g.from])).ages || {})[g.from];
    if (!ag || ag.error) { await new Promise((r) => setTimeout(r, 400)); ag = ((await ages(P, [g.from])).ages || {})[g.from]; }
    if (!ag || ag.error) { stop = 'unknown'; break; }  // age not readable: stop here rather than call this wallet the source
    const throwaway = ag && ag.exact && ag.count <= HOP_TX && ag.last != null && ag.last - ag.time <= HOP_LIFE;
    if (!throwaway) {
      source = { addr: g.from, amount: g.amount, time: g.time, sig: g.sig, activity: activity(ag) };
      step.fromSource = true; stop = 'source'; break;
    }
    seen.add(g.from); cur = g.from;
  }
  return { hops, source, stop };
}

// Amount pattern of the throwaway part of the chain, normalised to its largest amount and rounded to 5 %.
export function patternOf(hops) {
  const h = hops.filter((x) => !x.fromSource && x.asset === 'SOL');
  if (h.length < 3) return null;
  const max = Math.max(...h.map((x) => x.amount));
  if (!(max > 0)) return null;
  return h.map((x) => (Math.round((x.amount / max) * 20) / 20).toFixed(2).replace(/\.?0+$/, '') || '0').join('|');
}

// Where the dev sent its SOL after the launch (0.5 SOL or more, to wallets, not to pools or programs).
async function cashout(P, dev, created) {
  const items = [];
  let cursor = null;
  for (let p = 0; p < 3; p++) {
    const r = await history(P, dev, { before: cursor || undefined, limit: 100 });
    items.push(...r.items);
    if (r.done || !r.cursor || (r.items.length && r.items[r.items.length - 1].time < created)) break;
    cursor = r.cursor;
  }
  const by = new Map();
  for (const t of items) {
    if (!t.ok || (created && t.time < created)) continue;
    for (const tr of t.transfers || []) {
      if (tr.kind !== 'transfer' || tr.from !== dev || !tr.to || tr.to === dev || tr.asset !== 'SOL' || tr.amount < CASHOUT_MIN) continue;
      const x = by.get(tr.to) || { to: tr.to, amount: 0, n: 0, first: t.time, sig: t.signature };
      x.amount += tr.amount; x.n++;
      if (t.time < x.first) { x.first = t.time; x.sig = t.signature; }
      by.set(tr.to, x);
    }
  }
  let list = [...by.values()].sort((a, b) => b.amount - a.amount).slice(0, 10);
  if (list.length) {
    const kinds = await accountKinds(P, list.map((x) => x.to));
    list = list.filter((x) => { const k = kinds[x.to]; const l = labelOf(x.to); return (l && l.kind === 'exchange') || (k && k.kind === 'wallet'); }).slice(0, 4);
    const ag = (await ages(P, list.map((x) => x.to))).ages || {};
    for (const x of list) { const l = labelOf(x.to); x.amount = Math.round(x.amount * 1e4) / 1e4; if (l) { x.label = l.name; x.kind = l.kind; } x.activity = activity(ag[x.to]); }
  }
  return { list, items };
}

async function compute(P, mint) {
  const c = await creation(P, mint);
  if (!c) return { fp: null, items: [] };
  const [meta, chain, out] = await Promise.all([
    tokenMeta(P, [mint]).catch(() => ({})),
    chainUp(P, c.dev),
    cashout(P, c.dev, c.time),
  ]);
  const m = meta[mint] || {};
  const throwaway = chain.hops.filter((h) => !h.fromSource);
  const fp = {
    v: V, mint, name: m.name || null, symbol: m.symbol || null,
    dev: c.dev, created: c.time, creationSig: c.sig, launchpad: c.launchpad,
    hops: chain.hops, hopCount: throwaway.length,
    hopSeconds: throwaway.length > 1 ? Math.max(0, throwaway[0].time - throwaway[throwaway.length - 1].time) : null,
    pattern: patternOf(chain.hops), source: chain.source, stop: chain.stop,
    cashout: out.list, at: Date.now(),
  };
  return { fp, items: out.items };
}

// ---------- index ----------
function keysOf(fp) {
  const k = [`dev:${fp.dev}`];
  if (fp.source && !(fp.source.kind === 'exchange')) k.push(`src:${fp.source.addr}`);
  for (const x of fp.cashout || []) if (x.kind !== 'exchange') k.push(`dst:${x.to}`);
  if (fp.pattern) k.push(`pat:${fp.pattern}`);
  for (const h of fp.hops || []) if (!h.fromSource && h.funder !== fp.dev) k.push(`hop:${h.funder}`);
  return k;
}
async function save(fp) {
  mem.set(fp.mint, fp);
  const cmds = [['SET', K(`fp:${fp.mint}`), JSON.stringify(fp)], ['ZADD', K('all'), fp.created || 0, fp.mint]];
  for (const k of keysOf(fp)) cmds.push(['SADD', K(k), fp.mint]);
  await redisPipeline(cmds);
}
async function load(mints) {
  const out = {};
  const need = mints.filter((m) => { if (mem.has(m)) { out[m] = mem.get(m); return false; } return true; });
  if (need.length) {
    const r = await redisPipeline(need.map((m) => ['GET', K(`fp:${m}`)]));
    (r || []).forEach((v, i) => { if (v) try { const fp = JSON.parse(v); if (fp.v === V) out[need[i]] = fp; } catch { /* ignore */ } });
  }
  return out;
}
async function candidates(fp) {
  const keys = keysOf(fp);
  const r = await redisPipeline([...keys.map((k) => ['SMEMBERS', K(k)]), ['ZCARD', K('all')]]);
  if (!r) {
    const all = [...mem.values()].filter((x) => x.mint !== fp.mint);
    return { mints: all.filter((x) => keysOf(x).some((k) => keys.includes(k))).map((x) => x.mint), size: mem.size };
  }
  const size = r.pop() || 0;
  return { mints: [...new Set(r.flat().filter(Boolean))].filter((m) => m !== fp.mint), size };
}

// ---------- signals between two fingerprints ----------
const busy = (act) => act && act.perDay != null && act.perDay > BUSY;
export function signals(a, b) {
  const s = [];
  if (a.dev === b.dev) s.push({ k: 'dev', w: 1, text: `même wallet créateur (${short(a.dev)})`, sigs: [a.creationSig, b.creationSig] });
  const hb = new Map((b.hops || []).filter((h) => !h.fromSource).map((h) => [h.funder, h]));
  for (const h of (a.hops || []).filter((x) => !x.fromSource)) {
    if (hb.has(h.funder) && h.funder !== a.dev && h.funder !== b.dev) { s.push({ k: 'hop', w: 0.95, text: `même wallet jetable dans les deux chaînes (${short(h.funder)})`, sigs: [h.sig, hb.get(h.funder).sig] }); break; }
  }
  if (a.source && b.source && a.source.addr === b.source.addr && a.source.kind !== 'exchange') {
    const bz = busy(a.source.activity) || busy(b.source.activity);
    s.push({ k: 'src', w: bz ? 0.5 : 0.8, text: `même source de fonds en haut de la chaîne (${short(a.source.addr)})${bz ? ' — adresse très active, peut-être un service' : ''}`, sigs: [a.source.sig, b.source.sig] });
  }
  const db = new Map((b.cashout || []).map((x) => [x.to, x]));
  for (const x of a.cashout || []) {
    const y = db.get(x.to);
    if (!y) continue;
    const ex = x.kind === 'exchange';
    const bz = busy(x.activity) || busy(y.activity);
    s.push({ k: 'dst', w: ex ? 0.1 : bz ? 0.35 : 0.7, text: `argent envoyé à la même adresse après le lancement (${x.label || short(x.to)} : ${fr(x.amount)} SOL et ${fr(y.amount)} SOL)${ex ? ' — un exchange, signal faible' : bz ? ' — adresse très active, peut-être un service' : ''}`, sigs: [x.sig, y.sig] });
  }
  if (a.pattern && a.pattern === b.pattern) s.push({ k: 'pat', w: 0.5, text: `même chaîne de camouflage : ${a.hopCount} wallets jetables et même schéma de montants`, sigs: [] });
  const score = s.length ? Math.round((1 - s.reduce((p, x) => p * (1 - x.w), 1)) * 100) : 0;
  return { score, signals: s.sort((p, q) => q.w - p.w) };
}
const level = (n) => (n >= 80 ? 'Très probable' : n >= 60 ? 'Probable' : n >= 40 ? 'Possible' : 'Faible');

// ---------- public operations ----------
export async function fingerprint(P, mint, { fresh = false } = {}) {
  if (!isAddress(mint)) throw new ApiError('INVALID', 'Adresse de token invalide.', 400);
  if (!P.hasHelius) throw new ApiError('NEEDS_KEY', 'L\'empreinte du dev demande l\'historique complet (clé Helius).', 501);
  let fp = !fresh ? (await load([mint]))[mint] : null, items = null;
  if (!fp) {
    const r = await compute(P, mint);
    if (!r.fp) return { fp: null, reason: 'Transaction de création introuvable.' };
    fp = r.fp; items = r.items;
    if (fp.stop !== 'unknown') await save(fp);
  }
  return { fp, items };
}

export async function devLinks(P, mint) {
  const { fp, reason } = await fingerprint(P, mint);
  if (!fp) return { fp: null, reason, matches: [], indexSize: 0 };
  const { mints, size } = await candidates(fp);
  const fps = await load(mints.slice(0, 200));
  const matches = Object.values(fps).map((o) => {
    const r = signals(fp, o);
    return { mint: o.mint, name: o.name, symbol: o.symbol, dev: o.dev, created: o.created, score: r.score, level: level(r.score), signals: r.signals };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || (b.created || 0) - (a.created || 0));
  return { fp, matches, indexSize: size, credits: P.meter.credits };
}

export async function compare(P, a, b) {
  if (!isAddress(a) || !isAddress(b)) throw new ApiError('INVALID', 'Deux adresses de token valides sont nécessaires.', 400);
  if (a === b) throw new ApiError('INVALID', 'Les deux tokens sont identiques.', 400);
  const [A, B] = await Promise.all([fingerprint(P, a, { fresh: false }), fingerprint(P, b, { fresh: false })]);
  if (!A.fp || !B.fp) return { a: A.fp, b: B.fp, error: !A.fp ? `Token A : ${A.reason}` : `Token B : ${B.reason}` };
  const r = signals(A.fp, B.fp);
  // direct transfers between the two sides (dev and throwaway wallets)
  const own = (fp) => new Set([fp.dev, ...(fp.hops || []).filter((h) => !h.fromSource).map((h) => h.funder)]);
  const oa = own(A.fp), ob = own(B.fp);
  const items = [...(A.items || []), ...(B.items || [])];
  if (!A.items || !B.items) {
    const [ha, hb] = await Promise.all([A.items ? { items: A.items } : history(P, A.fp.dev, { limit: 100 }), B.items ? { items: B.items } : history(P, B.fp.dev, { limit: 100 })]);
    items.push(...(A.items ? [] : ha.items), ...(B.items ? [] : hb.items));
  }
  const direct = [], seen = new Set();
  for (const t of items) {
    if (!t.ok || seen.has(t.signature)) continue;
    for (const tr of t.transfers || []) {
      if (tr.kind !== 'transfer' || !tr.from || !tr.to || (tr.asset === 'SOL' && tr.amount <= 0.001)) continue;
      if ((oa.has(tr.from) && ob.has(tr.to)) || (ob.has(tr.from) && oa.has(tr.to))) { direct.push({ from: tr.from, to: tr.to, amount: tr.amount, asset: tr.asset, time: t.time, sig: t.signature }); seen.add(t.signature); }
    }
  }
  if (direct.length) {
    r.signals.unshift({ k: 'direct', w: 0.97, text: `${direct.length} transfert${direct.length > 1 ? 's' : ''} direct${direct.length > 1 ? 's' : ''} entre les wallets des deux devs`, sigs: direct.slice(0, 3).map((d) => d.sig) });
    r.score = Math.round((1 - r.signals.reduce((p, x) => p * (1 - x.w), 1)) * 100);
  }
  return { a: A.fp, b: B.fp, score: r.score, level: level(r.score), signals: r.signals, direct, credits: P.meter.credits };
}

// ---------- other launches from the same source ----------
// The dev uses a new wallet for each launch, but the money starts from the same place. From the source, every
// SOL it sent is followed downwards, wallet after wallet (direct transfers only, never swaps), until a wallet that
// creates a token is reached. Wallets with a long history are not followed: they are not throwaway hops.
// Cost: about 1 credit per wallet plus 1 per transaction read; capped by a credit budget.
const FWD_MIN = 0.005, BUSY_SIGS = 60;
export async function launches(P, source, { pages = 2, budget = 800, maxDepth = 14 } = {}) {
  if (!isAddress(source)) throw new ApiError('INVALID', 'Adresse source invalide.', 400);
  if (!P.hasHelius) throw new ApiError('NEEDS_KEY', 'La recherche demande l\'historique complet (clé Helius).', 501);
  const key = `launch:v1:${source}:${pages}:${budget}`;
  const cached = await cacheGet(key);
  if (cached) return { ...cached, cached: true };
  const t0 = Date.now(), start = P.meter.credits;

  // 1. what the source sent, most recent first
  const outs = new Map();
  let cursor = null, scanned = 0, oldest = null, complete = false;
  for (let p = 0; p < pages; p++) {
    const r = await history(P, source, { before: cursor || undefined, limit: 100 });
    scanned += r.items.length;
    for (const t of r.items) {
      if (!t.ok) continue;
      oldest = t.time;
      for (const tr of t.transfers || []) {
        if (tr.kind !== 'transfer' || tr.inner || tr.from !== source || tr.asset !== 'SOL' || !tr.to || tr.to === source || tr.amount < FWD_MIN) continue;
        if (!outs.has(tr.to)) outs.set(tr.to, { amount: tr.amount, time: t.time, sig: t.signature });
      }
    }
    if (r.done || !r.cursor) { complete = true; break; }
    cursor = r.cursor;
  }

  // 2. follow each branch down to a token creation
  const found = new Map(), seen = new Set([source]);
  let queue = [...outs].sort((a, b) => b[1].amount - a[1].amount).map(([w, x]) => ({ w, depth: 1, top: w, topAmount: x.amount, topSig: x.sig }));
  let nodes = 0, stopped = null;
  while (queue.length) {
    if (P.meter.credits - start >= budget) { stopped = 'budget'; break; }
    if (Date.now() - t0 > 45000) { stopped = 'time'; break; }
    const batch = queue.splice(0, 4).filter((n) => !seen.has(n.w));
    batch.forEach((n) => seen.add(n.w));
    const next = [];
    await mapLimit(batch, 4, async (n) => {
      nodes++;
      const sigs = ((await P.rpc('getSignaturesForAddress', [n.w, { limit: BUSY_SIGS, commitment: 'finalized' }], { only: (e) => e.helius })) || []).filter((s) => !s.err);
      const oldest6 = sigs.slice(-6).reverse().map((s) => s.signature);
      if (!oldest6.length) return;
      const { items } = await parseMany(P, oldest6, n.w);
      items.sort((a, b) => (a.time || 0) - (b.time || 0));
      let dev = false;
      for (const t of items) for (const c of t.createdMints || []) {
        if (t.feePayer !== n.w) continue;
        dev = true;
        if (!found.has(c.mint)) found.set(c.mint, { mint: c.mint, dev: n.w, time: t.time, sig: t.signature, launchpad: t.launchpad || null, depth: n.depth, top: n.top, topAmount: n.topAmount, topSig: n.topSig });
      }
      if (dev || sigs.length >= BUSY_SIGS || n.depth >= maxDepth) return;
      for (const t of items) for (const tr of t.transfers || []) {
        if (tr.kind === 'transfer' && !tr.inner && tr.from === n.w && tr.to && tr.to !== n.w && tr.asset === 'SOL' && tr.amount >= FWD_MIN && !seen.has(tr.to)) next.push({ ...n, w: tr.to, depth: n.depth + 1 });
      }
    });
    queue = [...next, ...queue]; // depth first: finish a chain before starting the next one
  }
  const list = [...found.values()].sort((a, b) => (b.time || 0) - (a.time || 0));
  if (list.length) {
    const meta = await tokenMeta(P, list.map((x) => x.mint)).catch(() => ({}));
    for (const x of list) { const m = meta[x.mint] || {}; x.name = m.name || null; x.symbol = m.symbol || null; x.liquidity = m.liquidity ?? null; x.mcap = m.mcap ?? null; }
  }
  const out = { source, scanned, from: oldest, sourceComplete: complete, branches: outs.size, followed: nodes, pending: queue.length, stopped, launches: list, credits: P.meter.credits - start };
  if (!stopped) await cacheSet(key, out);
  return out;
}
