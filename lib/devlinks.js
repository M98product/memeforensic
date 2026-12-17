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
import { parseTx } from './parse.js';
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
// The dev uses a new wallet for each launch, but the money starts from the same place. A launch tree looks like:
// source → one wallet → split into many equal parts → chains of throwaway wallets → the dev and the launch buyers.
// From each transfer of the source, ONE path is followed down (direct SOL transfers only, never swaps) to its end.
// The last wallet either created a token, or bought one at launch: that token is the candidate. A candidate is
// confirmed only when its own fingerprint leads back to the same source.
const FWD_MIN = 0.005, BUSY_SIGS = 60;
async function step(P, w) {
  const key = `fwd:v3:${w}`;
  const c = await cacheGet(key);
  if (c) return c;
  const sigs = ((await P.rpc('getSignaturesForAddress', [w, { limit: BUSY_SIGS, commitment: 'finalized' }], { only: (e) => e.helius })) || []).filter((s) => !s.err);
  // oldest transactions (funding, token creation) and newest ones (where the money went: some wallets first
  // collect several incoming transfers before sending everything on)
  let items;
  if (sigs.length >= BUSY_SIGS) {
    // long history (a dev keeps trading after its launch): read its very first transactions, in order
    const f = await firstTxs(P, w, 10);
    items = f.items || [];
  } else {
    const pick = [...new Set([...sigs.slice(-10), ...sigs.slice(0, 4)].map((s) => s.signature))];
    items = pick.length ? (await parseMany(P, pick, w)).items : [];
  }
  items.sort((a, b) => (a.time || 0) - (b.time || 0));
  let created = null, bought = null;
  const next = [];
  for (const t of items) {
    for (const cm of t.createdMints || []) if (t.feePayer === w && !created) created = { mint: cm.mint, time: t.time, sig: t.signature, launchpad: t.launchpad || null };
    const ch = (t.tokenChanges || {})[w] || {};
    for (const [m, v] of Object.entries(ch)) if (v > 0 && m !== 'So11111111111111111111111111111111111111112' && !bought && t.signature) bought = { mint: m, time: t.time, sig: t.signature };
    for (const tr of t.transfers || []) if (tr.kind === 'transfer' && !tr.inner && tr.from === w && tr.to && tr.to !== w && tr.asset === 'SOL' && tr.amount >= FWD_MIN) next.push({ to: tr.to, amount: tr.amount, sig: t.signature });
  }
  const out = { busy: sigs.length >= BUSY_SIGS, created, bought, next: sigs.length >= BUSY_SIGS ? [] : next };
  if (sigs.length && !out.busy && Date.now() / 1000 - (items[items.length - 1] || {}).time > 3600) await cacheSet(key, out);
  return out;
}
async function followPath(P, top, maxDepth, trace) {
  let w = top.w; const seen = new Set();
  for (let d = 1; d <= maxDepth; d++) {
    if (seen.has(w)) return null; seen.add(w);
    const s = await step(P, w);
    if (trace) trace.push({ w, busy: s.busy, created: s.created && s.created.mint, bought: s.bought && s.bought.mint, next: s.next.length });
    if (s.created) return { kind: 'created', mint: s.created.mint, wallet: w, sig: s.created.sig, time: s.created.time, depth: d };
    if (s.busy) return s.bought ? { kind: 'bought', mint: s.bought.mint, wallet: w, sig: s.bought.sig, time: s.bought.time, depth: d } : null;
    if (!s.next.length) return s.bought ? { kind: 'bought', mint: s.bought.mint, wallet: w, sig: s.bought.sig, time: s.bought.time, depth: d } : null;
    w = s.next.sort((a, b) => b.amount - a.amount)[0].to;
  }
  return null;
}
export async function launches(P, source, { pages = 2, offset = 0, count = 16, maxDepth = 14, hint = null } = {}) {
  if (!isAddress(source)) throw new ApiError('INVALID', 'Adresse source invalide.', 400);
  if (!P.hasHelius) throw new ApiError('NEEDS_KEY', 'La recherche demande l\'historique complet (clé Helius).', 501);
  const t0 = Date.now(), start = P.meter.credits;
  // 1. what the source sent (recent first), kept for 10 minutes
  const okey = `srcout:v1:${source}:${pages}`;
  let src = await cacheGet(okey);
  if (!src || Date.now() - src.at > 600000) {
    const outs = new Map();
    let cursor = null, scanned = 0, from = null, complete = false;
    for (let p = 0; p < pages; p++) {
      const r = await history(P, source, { before: cursor || undefined, limit: 100 });
      scanned += r.items.length;
      for (const t of r.items) {
        if (!t.ok) continue;
        from = t.time;
        for (const tr of t.transfers || []) {
          if (tr.kind !== 'transfer' || tr.inner || tr.from !== source || tr.asset !== 'SOL' || !tr.to || tr.to === source || tr.amount < FWD_MIN) continue;
          if (!outs.has(tr.to)) outs.set(tr.to, { w: tr.to, amount: tr.amount, time: t.time, sig: t.signature });
        }
      }
      if (r.done || !r.cursor) { complete = true; break; }
      cursor = r.cursor;
    }
    src = { at: Date.now(), scanned, from, complete, outs: [...outs.values()].sort((a, b) => b.amount - a.amount) };
    await cacheSet(okey, src);
  }
  // 2. one path per transfer, a few at a time
  // with a hint (the amount that started the known dev chain), transfers of the same size are followed first
  const order = hint > 0 ? [...src.outs].sort((a, b) => Math.abs(Math.log(a.amount / hint)) - Math.abs(Math.log(b.amount / hint))) : src.outs;
  const slice = order.slice(offset, offset + count);
  const ends = [];
  let done = 0, failed = 0, skipped = 0; const errs = [], endsAll = [];
  await mapLimit(slice, 2, async (top) => {
    if (Date.now() - t0 > 42000) { skipped++; return; }
    let e = null, ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      try { e = await followPath(P, top, maxDepth); ok = true; }
      catch (err) { errs.push(String(err && err.message || err).slice(0, 120)); await new Promise((r) => setTimeout(r, 800)); }
    }
    if (!ok) { failed++; return; }
    done++;
    endsAll.push({ top: top.w, amount: top.amount, time: top.time, end: e ? `${e.kind}:${e.mint.slice(0, 6)}@${e.depth}` : null });
    if (e) ends.push({ ...e, top: top.w, topAmount: top.amount, topSig: top.sig, topTime: top.time });
  });
  // 3. one line per token
  const by = new Map();
  for (const e of ends) {
    const x = by.get(e.mint) || { mint: e.mint, created: null, bought: 0, paths: 0, tops: [], sigs: [] };
    x.paths++; if (!x.tops.includes(e.top)) x.tops.push(e.top);
    if (e.kind === 'created') x.created = { dev: e.wallet, sig: e.sig, time: e.time, depth: e.depth }; else x.bought++;
    if (x.sigs.length < 3) x.sigs.push(e.sig);
    by.set(e.mint, x);
  }
  const list = [...by.values()];
  if (list.length) {
    const meta = await tokenMeta(P, list.map((x) => x.mint)).catch(() => ({}));
    const fps = await load(list.map((x) => x.mint));
    for (const x of list) {
      const m = meta[x.mint] || {}; x.name = m.name || null; x.symbol = m.symbol || null; x.liquidity = m.liquidity ?? null; x.mcap = m.mcap ?? null;
      const fp = fps[x.mint];
      if (fp) { x.confirmed = !!(fp.source && fp.source.addr === source); x.dev = fp.dev; x.createdAt = fp.created; x.sourceOfToken = fp.source ? fp.source.addr : null; }
    }
  }
  return { source, scanned: src.scanned, from: src.from, sourceComplete: src.complete, branches: src.outs.length, offset, followed: done, failed, skipped, next: offset + count < src.outs.length ? offset + count - skipped : null,
    tokens: list.sort((a, b) => (b.created ? 1 : 0) - (a.created ? 1 : 0) || b.paths - a.paths), credits: P.meter.credits - start };
}

export async function pathTrace(P, w) {
  const trace = [];
  const end = await followPath(P, { w }, 14, trace);
  return { end, trace, credits: P.meter.credits };
}

// ---------- past launches, found through the money that comes back ----------
// After a launch, the dev's wallets (dev and launch buyers) send their proceeds back to the source. Every wallet
// that sent SOL to the source is read: the tokens it created or traded are the dev's earlier launches. A token is
// counted once per returning wallet; results accumulate in Redis so the search can be continued page after page.
const SKIP_MINTS = new Set(['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
async function walletTokens(P, w) {
  const sigs = ((await P.rpc('getSignaturesForAddress', [w, { limit: BUSY_SIGS, commitment: 'finalized' }], { only: (e) => e.helius })) || []).filter((s) => !s.err);
  let items;
  if (sigs.length >= BUSY_SIGS) items = (await firstTxs(P, w, 10)).items || [];
  else { const pick = [...new Set([...sigs.slice(-10), ...sigs.slice(0, 4)].map((s) => s.signature))]; items = pick.length ? (await parseMany(P, pick, w)).items : []; }
  const out = new Map();
  for (const t of items) {
    if (!t.ok) continue;
    for (const cm of t.createdMints || []) if (t.feePayer === w && cm.decimals <= 9 && /pump$|bonk$/.test(cm.mint) || (t.feePayer === w && t.launchpad && cm.mint)) out.set(cm.mint, { mint: cm.mint, created: true, time: t.time, sig: t.signature });
    for (const m of Object.keys((t.tokenChanges || {})[w] || {})) if (!SKIP_MINTS.has(m) && !out.has(m)) out.set(m, { mint: m, created: false, time: t.time, sig: t.signature });
  }
  // a wallet with no token of its own may be a relay: who paid into it?
  const feeders = [];
  if (!out.size) for (const t of items) for (const tr of t.transfers || []) if (t.ok && tr.kind === 'transfer' && tr.to === w && tr.from && tr.from !== w && tr.asset === 'SOL' && tr.amount >= 0.05 && !labelOf(tr.from) && !feeders.includes(tr.from)) feeders.push(tr.from);
  return { tokens: [...out.values()].slice(0, 6), feeders: feeders.slice(0, 4), busy: sigs.length >= BUSY_SIGS, count: sigs.length };
}
export async function pastLaunches(P, source, { cursor = null, pages = 3, max = 20 } = {}) {
  if (!isAddress(source)) throw new ApiError('INVALID', 'Adresse source invalide.', 400);
  if (!P.hasHelius) throw new ApiError('NEEDS_KEY', 'La recherche demande l\'historique complet (clé Helius).', 501);
  const t0 = Date.now(), start = P.meter.credits;
  const senders = new Map();
  let cur = cursor, oldest = null, done = false, scanned = 0;
  for (let p = 0; p < pages; p++) {
    const r = await history(P, source, { before: cur || undefined, limit: 100 });
    scanned += r.items.length;
    for (const t of r.items) {
      if (!t.ok) continue;
      oldest = t.time;
      for (const tr of t.transfers || []) {
        if (tr.kind !== 'transfer' || tr.to !== source || !tr.from || tr.from === source || tr.asset !== 'SOL' || tr.amount < 0.05 || labelOf(tr.from)) continue;
        const x = senders.get(tr.from) || { w: tr.from, amount: 0, time: t.time, sig: t.signature };
        x.amount += tr.amount; senders.set(tr.from, x);
      }
    }
    cur = r.cursor;
    if (r.done || !r.cursor) { done = true; break; }
  }
  const seenKey = K(`pastw:${source}`), resKey = K(`past:${source}`);
  const list = [...senders.values()];
  const known = list.length ? await redisPipeline(list.map((x) => ['SISMEMBER', seenKey, x.w])) : [];
  const todo = list.filter((x, i) => !(known && known[i])).slice(0, max);
  const left = list.filter((x, i) => !(known && known[i])).length - todo.length;
  let read = 0, failed = 0;
  const found = [];
  const again = async (fn) => { for (let i = 0; ; i++) { try { return await fn(); } catch (e) { if (i >= 2) throw e; await new Promise((r) => setTimeout(r, 900 * (i + 1))); } } };
  for (const x of todo) {
    if (Date.now() - t0 > 44000) { failed++; continue; }
    try {
      const r = await again(() => walletTokens(P, x.w));
      const push = (tk, via) => found.push({ ...tk, wallet: via || x.w, back: Math.round(x.amount * 1e4) / 1e4, backSig: x.sig, backTime: x.time });
      for (const tk of r.tokens) push(tk);
      for (const f of r.feeders || []) {
        if (f === source || Date.now() - t0 > 44000) continue;
        try { const r2 = await again(() => walletTokens(P, f)); for (const tk of r2.tokens) push(tk, f); } catch { /* relay feeder unreadable: skipped */ }
      }
      read++;
      await redisPipeline([['SADD', seenKey, x.w]]);
    } catch { failed++; }
  }
  if (found.length) {
    const prev = await redisPipeline(found.map((f) => ['HGET', resKey, f.mint]));
    const cmds = [];
    const merged = new Map();
    found.forEach((f, i) => {
      let x = merged.get(f.mint);
      if (!x) { try { x = prev && prev[i] ? JSON.parse(prev[i]) : null; } catch { x = null; } x = x || { mint: f.mint, wallets: [], dev: null, first: f.time }; merged.set(f.mint, x); }
      if (!x.wallets.some((w) => w.w === f.wallet)) x.wallets.push({ w: f.wallet, back: f.back, backSig: f.backSig, sig: f.sig, created: f.created });
      if (f.created) { x.dev = f.wallet; x.creationSig = f.sig; }
      if (f.time && (!x.first || f.time < x.first)) x.first = f.time;
    });
    for (const x of merged.values()) cmds.push(['HSET', resKey, x.mint, JSON.stringify(x)]);
    await redisPipeline(cmds);
  }
  const all = await redisPipeline([['HVALS', resKey]]);
  const tokens = ((all && all[0]) || []).map((v) => { try { return JSON.parse(v); } catch { return null; } }).filter(Boolean);
  if (tokens.length) {
    const meta = {};
    for (let i = 0; i < tokens.length && i < 300; i += 100) Object.assign(meta, await tokenMeta(P, tokens.slice(i, i + 100).map((x) => x.mint)).catch(() => ({})));
    const fps = await load(tokens.slice(0, 200).map((x) => x.mint));
    for (const x of tokens) { const m = meta[x.mint] || {}; x.name = m.name || null; x.symbol = m.symbol || null; x.liquidity = m.liquidity ?? null; const fp = fps[x.mint]; if (fp) { x.fpDev = fp.dev; x.fpSource = fp.source ? fp.source.addr : null; x.confirmed = !!(fp.source && fp.source.addr === source); } }
  }
  tokens.sort((a, b) => (b.dev ? 1 : 0) - (a.dev ? 1 : 0) || b.wallets.length - a.wallets.length || (b.first || 0) - (a.first || 0));
  return { source, scanned, oldest, done, cursor: left > 0 || failed > 0 ? cursor : cur, sendersOnPages: list.length, read, failed, left,
    tokens: tokens.map((x) => ({ mint: x.mint, name: x.name, symbol: x.symbol, n: x.wallets.length, dev: x.dev || null, first: x.first, liquidity: x.liquidity, confirmed: x.confirmed ?? null, fpSource: x.fpSource || null, back: Math.round(x.wallets.reduce((s, w) => s + (w.back || 0), 0) * 100) / 100, ex: x.wallets[0].backSig })),
    senders: list.sort((a, b) => b.amount - a.amount).slice(0, 30).map((x) => [x.w, Math.round(x.amount * 100) / 100, x.time]),
    credits: P.meter.credits - start };
}

// ---------- every token a wallet traded or created (compact) ----------
export async function walletMints(P, address, { pages = 5, cursor = null } = {}) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  const by = new Map(), outs = new Map();
  let cur = cursor, scanned = 0, oldest = null, newest = null, done = false;
  for (let p = 0; p < pages; p++) {
    const r = await history(P, address, { before: cur || undefined, limit: 100 });
    scanned += r.items.length;
    for (const t of r.items) {
      if (!t.ok) continue;
      if (!newest) newest = t.time; oldest = t.time;
      for (const cm of t.createdMints || []) if (t.feePayer === address && t.launchpad) { const x = by.get(cm.mint) || { mint: cm.mint, n: 0, buys: 0, sells: 0, first: t.time, last: t.time }; x.created = t.signature; by.set(cm.mint, x); }
      for (const tr of t.transfers || []) {
        if (tr.kind !== 'transfer' || tr.inner || tr.from !== address || !tr.to || tr.to === address || tr.asset !== 'SOL' || tr.amount < 0.3 || labelOf(tr.to)) continue;
        const o = outs.get(tr.to) || { w: tr.to, sol: 0, n: 0, first: t.time, sig: t.signature };
        o.sol += tr.amount; o.n++; if (t.time <= o.first) { o.first = t.time; o.sig = t.signature; }
        outs.set(tr.to, o);
      }
      for (const [m, v] of Object.entries((t.tokenChanges || {})[address] || {})) {
        if (SKIP_MINTS.has(m) || !v) continue;
        const x = by.get(m) || { mint: m, n: 0, buys: 0, sells: 0, first: t.time, last: t.time, sig: t.signature };
        x.n++; if (v > 0) x.buys++; else x.sells++;
        x.first = Math.min(x.first, t.time); x.last = Math.max(x.last, t.time); x.firstSig = t.signature;
        by.set(m, x);
      }
    }
    cur = r.cursor;
    if (r.done || !r.cursor) { done = true; break; }
  }
  const list = [...by.values()].sort((a, b) => b.first - a.first);
  const meta = {};
  for (let i = 0; i < list.length && i < 300; i += 100) Object.assign(meta, await tokenMeta(P, list.slice(i, i + 100).map((x) => x.mint)).catch(() => ({})));
  for (const x of list) { const m = meta[x.mint] || {}; x.name = m.name || null; x.symbol = m.symbol || null; x.liquidity = m.liquidity != null ? Math.round(m.liquidity) : null; }
  return { address, scanned, newest, oldest, done, cursor: done ? null : cur, tokens: list,
    outs: [...outs.values()].map((o) => ({ ...o, sol: Math.round(o.sol * 100) / 100 })).sort((a, b) => b.sol - a.sol).slice(0, 150), credits: P.meter.credits };
}

// ---------- fingerprints of several tokens, compact ----------
export async function fpBatch(P, mints) {
  const t0 = Date.now(), out = [];
  for (const m of [...new Set(mints)].filter(isAddress).slice(0, 8)) {
    if (Date.now() - t0 > 46000) { out.push({ mint: m, skipped: true }); continue; }
    try {
      const { fp, reason } = await fingerprint(P, m);
      out.push(fp ? { mint: m, name: fp.name, dev: fp.dev, created: fp.created, hops: fp.hopCount, pattern: fp.pattern, source: fp.source ? fp.source.addr : null, stop: fp.stop, cashout: (fp.cashout || []).map((x) => [x.to, x.amount]) } : { mint: m, error: reason });
    } catch (e) { out.push({ mint: m, error: String(e.message || e).slice(0, 100) }); }
  }
  return { fps: out, credits: P.meter.credits };
}

// ---------- Max mode ----------
// The reasoning, step by step:
//  1. the token's fingerprint gives the source of the dev's funds;
//  2. the wallets that finance the source are compared with the token's first buyers: a wallet that both pays
//     the source and buys the token seconds after its creation is the dev's main wallet;
//  3. every token that wallet bought is read; those bought within a minute of their creation are candidates;
//  4. each candidate gets its own fingerprint: funded by the same source or by the main wallet = confirmed,
//     otherwise probable (bought at launch by the main wallet, dev funded elsewhere).
const FAST = 60;
// Everyone whose balance of the token went up in the first 5 minutes (at most 800 transactions, 10 credits per 100).
async function earlyBuyers(P, mint) {
  const key = `early:v1:${mint}`;
  const c = await cacheGet(key);
  if (c) return { created: c.created, txs: c.txs, early: new Map(c.early) };
  const early = new Map();
  let created = null, token = null, txs = 0;
  for (let p = 0; p < 8; p++) {
    const res = await P.rpc('getTransactionsForAddress', [mint, { transactionDetails: 'full', sortOrder: 'asc', limit: 100, encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized', filters: { status: 'succeeded' }, ...(token ? { paginationToken: token } : {}) }], { only: (e) => e.helius });
    const page = Array.isArray(res) ? res : (res && (res.data || res.transactions)) || [];
    token = res && !Array.isArray(res) ? res.paginationToken || null : null;
    let last = null;
    for (const raw of page) {
      if (!raw || !raw.transaction) continue;
      const t = parseTx(raw, mint); txs++; last = t.time;
      if (created == null && (t.createdMints || []).some((x) => x.mint === mint)) created = t.time;
      for (const [w, ch] of Object.entries(t.tokenChanges || {})) if (ch[mint] > 0 && !early.has(w)) early.set(w, { time: t.time, sig: t.signature });
    }
    if (!token || !page.length || (created != null && last != null && last - created > 300)) break;
  }
  if (created != null && Date.now() / 1000 - created > 900) await cacheSet(key, { created, txs, early: [...early] });
  return { created, early, txs };
}
export async function masters(P, source, mint, pages = 3) {
  if (!isAddress(source) || !isAddress(mint)) throw new ApiError('INVALID', 'Adresses invalides.', 400);
  if (!P.hasHelius) throw new ApiError('NEEDS_KEY', 'Le mode Max demande l\'historique complet (clé Helius).', 501);
  const { created, early, txs } = await earlyBuyers(P, mint);
  const fund = new Map([[source, { w: source, sent: 0, self: true }]]);
  const ff = await firstFunding(P, source).catch(() => null);
  if (ff && ff.funding && !labelOf(ff.funding.from)) fund.set(ff.funding.from, { w: ff.funding.from, sent: ff.funding.amount, first: true, sig: ff.funding.sig });
  let cur = null;
  for (let p = 0; p < pages; p++) {
    const r = await history(P, source, { before: cur || undefined, limit: 100 });
    for (const t of r.items) for (const tr of t.transfers || []) {
      if (!t.ok || tr.kind !== 'transfer' || tr.to !== source || !tr.from || tr.from === source || tr.asset !== 'SOL' || tr.amount < 0.5 || labelOf(tr.from)) continue;
      const x = fund.get(tr.from) || { w: tr.from, sent: 0, sig: t.signature }; x.sent += tr.amount; fund.set(tr.from, x);
    }
    cur = r.cursor; if (r.done || !r.cursor) break;
  }
  const list = [...fund.values()].map((x) => { const e = early.get(x.w); return { ...x, sent: Math.round(x.sent * 100) / 100, bought: !!e, delay: e && created ? e.time - created : null, buySig: e ? e.sig : null }; });
  const found = list.filter((x) => x.bought && x.delay != null && x.delay <= 300).sort((a, b) => a.delay - b.delay);
  return { source, mint, created, earlyBuyers: early.size, earlyTxs: txs, funders: list.length, masters: found, others: list.filter((x) => !x.bought && !x.self).sort((a, b) => b.sent - a.sent).slice(0, 5), credits: P.meter.credits };
}
export async function maxScan(P, master, source, items) {
  if (!isAddress(master)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  const t0 = Date.now(), rows = [];
  for (const it of items.slice(0, 6)) {
    if (!isAddress(it.mint)) continue;
    if (Date.now() - t0 > 44000) { rows.push({ mint: it.mint, verdict: 'skipped' }); continue; }
    try {
      const c = await creation(P, it.mint);
      if (!c) { rows.push({ mint: it.mint, verdict: 'nocreation' }); continue; }
      const delay = it.t ? it.t - c.time : null;
      const row = { mint: it.mint, created: c.time, dev: c.dev, creationSig: c.sig, delay };
      if (delay == null || delay > FAST || delay < -5) { rows.push({ ...row, verdict: 'late' }); continue; }
      const { fp } = await fingerprint(P, it.mint);
      if (!fp) { rows.push({ ...row, verdict: 'probable', why: 'acheté au lancement ; financement du dev non lisible' }); continue; }
      row.name = fp.name; row.symbol = fp.symbol; row.hops = fp.hopCount; row.pattern = fp.pattern || null;
      row.cashout = (fp.cashout || []).map((x) => ({ to: x.to, amount: x.amount, sig: x.sig, label: x.label || null, kind: x.kind || null, activity: x.activity || null })); row.fpSource = fp.source ? fp.source.addr : null; row.fpLabel = fp.source && fp.source.label ? fp.source.label : null;
      const hopHit = (fp.hops || []).find((h) => h.funder === master || (source && h.funder === source));
      if (c.dev === master) { row.verdict = 'confirmed'; row.why = 'créé par le wallet principal lui-même'; row.proof = c.sig; }
      else if (hopHit) { row.verdict = 'confirmed'; row.why = hopHit.funder === master ? (fp.hopCount ? `dev financé par le wallet principal à travers ${fp.hopCount} wallets jetables` : 'dev financé directement par le wallet principal') : `dev financé depuis la même source${fp.hopCount ? `, à travers ${fp.hopCount} wallets jetables` : ''}`; row.proof = hopHit.sig; }
      else { row.verdict = 'probable'; row.why = `acheté par le wallet principal ${delay <= 0 ? 'dans la seconde' : `${delay} s`} après la création ; dev financé ailleurs${row.fpLabel ? ` (${row.fpLabel})` : ''}`; }
      rows.push(row);
    } catch (e) { rows.push({ mint: it.mint, verdict: 'error', why: String(e.message || e).slice(0, 100) }); }
  }
  return { rows, credits: P.meter.credits };
}

// ---------- Max: wallets above the main wallet (its older wallets) ----------
export async function upChain(P, address, max = 6) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  const out = [], seen = new Set([address]);
  let cur = address, stop = 'limit';
  for (let i = 0; i < max; i++) {
    const ff = await firstFunding(P, cur);
    const g = ff && ff.funding;
    if (!g) { stop = 'none'; break; }
    const label = g.label || labelOf(g.from);
    out.push({ wallet: cur, funder: g.from, amount: g.amount, asset: g.asset, time: g.time, sig: g.sig, label: label ? label.name : null, kind: label ? label.kind : null });
    if (label) { stop = 'label'; break; }
    if (seen.has(g.from)) { stop = 'loop'; break; }
    seen.add(g.from); cur = g.from;
  }
  return { address, chain: out, stop, credits: P.meter.credits };
}
// ---------- Max: tokens created by a list of wallets (wallets the main wallet paid) ----------
export async function createdBy(P, addresses) {
  const t0 = Date.now(), rows = [];
  for (const w of [...new Set(addresses)].filter(isAddress).slice(0, 6)) {
    if (Date.now() - t0 > 44000) { rows.push({ w, skipped: true }); continue; }
    try {
      const r = await walletTokens(P, w);
      rows.push({ w, count: r.count, busy: r.busy, created: r.tokens.filter((t) => t.created).map((t) => ({ mint: t.mint, time: t.time, sig: t.sig })), traded: r.tokens.filter((t) => !t.created).length });
    } catch (e) { rows.push({ w, error: String(e.message || e).slice(0, 80) }); }
  }
  const mints = rows.flatMap((r) => (r.created || []).map((c) => c.mint));
  const meta = mints.length ? await tokenMeta(P, mints).catch(() => ({})) : {};
  for (const r of rows) for (const c of r.created || []) { const m = meta[c.mint] || {}; c.name = m.name || null; c.symbol = m.symbol || null; c.liquidity = m.liquidity != null ? Math.round(m.liquidity) : null; }
  return { rows, credits: P.meter.credits };
}

// ---------- Max: a paid wallet that created nothing may be the first throwaway of a new chain ----------
// The money is followed down, direct SOL transfers only, through short-lived wallets, until a wallet creates a token.
export async function downChain(P, addresses) {
  const t0 = Date.now(), rows = [];
  for (const w of [...new Set(addresses)].filter(isAddress).slice(0, 4)) {
    if (Date.now() - t0 > 40000) { rows.push({ w, skipped: true }); continue; }
    try {
      const trace = [];
      const end = await followPath(P, { w }, 12, trace);
      rows.push({ w, path: trace.map((x) => x.w), end: end && end.kind === 'created' && end.depth > 1 ? { mint: end.mint, wallet: end.wallet, sig: end.sig, time: end.time, depth: end.depth } : null });
    } catch (e) { rows.push({ w, error: String(e.message || e).slice(0, 80) }); }
  }
  const mints = rows.filter((r) => r.end).map((r) => r.end.mint);
  const meta = mints.length ? await tokenMeta(P, mints).catch(() => ({})) : {};
  for (const r of rows) if (r.end) { const m = meta[r.end.mint] || {}; r.end.name = m.name || null; r.end.symbol = m.symbol || null; r.end.liquidity = m.liquidity != null ? Math.round(m.liquidity) : null; }
  return { rows, credits: P.meter.credits };
}
// ---------- Max: who bought each token in its very first seconds ----------
export async function launchBuyers(P, mints, window = 10) {
  const t0 = Date.now(), rows = [];
  for (const m of [...new Set(mints)].filter(isAddress).slice(0, 3)) {
    if (Date.now() - t0 > 38000) { rows.push({ mint: m, skipped: true }); continue; }
    try {
      const { created, early } = await earlyBuyers(P, m);
      if (created == null) { rows.push({ mint: m, buyers: [], created: null }); continue; }
      const buyers = [...early].map(([w, e]) => ({ w, delay: e.time - created, sig: e.sig })).filter((x) => x.delay >= 0 && x.delay <= window).sort((a, b) => a.delay - b.delay).slice(0, 60);
      rows.push({ mint: m, created, buyers });
    } catch (e) { rows.push({ mint: m, error: String(e.message || e).slice(0, 80) }); }
  }
  return { rows, credits: P.meter.credits };
}
// ---------- Max: first funding and size of a list of wallets ----------
export async function fundersOf(P, addresses) {
  const t0 = Date.now(), rows = [];
  const list = [...new Set(addresses)].filter(isAddress).slice(0, 8);
  const ag = list.length ? ((await ages(P, list).catch(() => ({}))).ages || {}) : {};
  for (const w of list) {
    const a = ag[w] || null;
    const row = { w, count: a ? a.count : null, exact: a ? !!a.exact : null, first: a && a.exact ? a.time : null };
    if (Date.now() - t0 > 40000) { rows.push({ ...row, skipped: true }); continue; }
    try {
      const ff = await firstFunding(P, w);
      const g = ff && ff.funding;
      if (g) { const l = g.label || labelOf(g.from); Object.assign(row, { from: g.from, amount: g.amount, time: g.time, sig: g.sig, label: l ? l.name : null }); }
    } catch (e) { row.error = String(e.message || e).slice(0, 80); }
    rows.push(row);
  }
  return { rows, credits: P.meter.credits };
}
