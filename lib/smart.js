// Smart Wallets: find wallets that keep buying tokens early, measure what they really made, rank them.
// Realized profit is computed in SOL from the wallet's own swaps (verified on-chain).
// Unrealized value and token creation dates come from Jupiter (estimated). Nothing is guessed:
// a position whose history is incomplete is left out of the statistics and counted as such.
import { ApiError } from './rpc.js';
import { parseTx } from './parse.js';
import { isAddress, accountKinds } from './core.js';
import { labelOf, WSOL } from './constants.js';
import { cacheGet, cacheSet, redisPipeline, usageToday } from './cache.js';
import { universe } from './tokens.js';

const STABLES = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
const DAY = 86400;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);

// ---------- 1. transactions → trade events ----------
// buy / sell: one token against SOL (wSOL included). in / out: token moved without a SOL counterpart
// (transfer, airdrop). skip: quoted in a stablecoin or token-to-token. The last three make the
// position incomplete: its cost is not known, so it is never counted as a win or a loss.
export function extractTrades(txs, address) {
  const ev = [];
  for (const t of txs) {
    if (!t || !t.ok || !t.focusTokens) continue;
    const tok = Object.entries(t.focusTokens).filter(([m, d]) => m !== WSOL && !STABLES.has(m) && d !== 0);
    if (!tok.length) continue;
    const fee = t.feePayer === address ? t.fee || 0 : 0;
    const solSide = (t.focusSol || 0) + (t.focusTokens[WSOL] || 0);
    const stableSide = Object.entries(t.focusTokens).filter(([m]) => STABLES.has(m)).reduce((a, [, d]) => a + d, 0);
    if (tok.length > 1) { for (const [mint] of tok) ev.push({ t: t.time, sig: t.signature, mint, kind: 'skip' }); continue; }
    const [mint, d] = tok[0];
    const base = { t: t.time, sig: t.signature, mint };
    if (d > 0 && solSide < -0.005) ev.push({ ...base, kind: 'buy', qty: d, sol: -solSide + fee });
    else if (d < 0 && solSide > 0.0005) ev.push({ ...base, kind: 'sell', qty: -d, sol: Math.max(0, solSide - fee) });
    else if (Math.abs(stableSide) > 0.01) ev.push({ ...base, kind: 'skip' });
    else ev.push({ ...base, kind: d > 0 ? 'in' : 'out' });
  }
  return ev.sort((a, b) => (a.t || 0) - (b.t || 0));
}

// ---------- 2. events → positions, statistics, score ----------
export function computePerf(events, info = {}, now = Date.now() / 1000) {
  const pos = new Map();
  const sells = [];
  for (const e of events) {
    let p = pos.get(e.mint);
    if (!p) { p = { mint: e.mint, qty: 0, cost: 0, bought: 0, spent: 0, costSold: 0, proceeds: 0, realized: 0, nBuys: 0, nSells: 0, firstBuy: null, lastSell: null, last: null, incomplete: false, why: null }; pos.set(e.mint, p); }
    p.last = e.t;
    if (e.kind === 'buy') { p.qty += e.qty; p.cost += e.sol; p.bought += e.qty; p.spent += e.sol; p.nBuys++; if (p.firstBuy == null) p.firstBuy = e.t; }
    else if (e.kind === 'sell') {
      if (p.qty <= 0 || e.qty > p.qty * 1.02) { p.incomplete = true; p.why = p.why || 'vendu plus que ce qui a été acheté sur la période lue'; }
      const q = Math.min(e.qty, Math.max(0, p.qty));
      const basis = p.qty > 0 ? (p.cost / p.qty) * q : 0;
      const got = e.qty > 0 ? e.sol * (q / e.qty) : 0;
      p.realized += got - basis; p.costSold += basis; p.proceeds += e.sol; p.qty -= q; p.cost -= basis; p.nSells++; p.lastSell = e.t;
      sells.push({ t: e.t, mint: e.mint, pnl: got - basis });
    } else { p.incomplete = true; p.why = p.why || (e.kind === 'skip' ? 'échange en stablecoin ou token contre token' : e.kind === 'in' ? 'tokens reçus sans achat' : 'tokens envoyés sans vente'); }
  }
  const all = [...pos.values()];
  const traded = all.filter((p) => p.nBuys > 0);
  const complete = traded.filter((p) => !p.incomplete);
  const closed = complete.filter((p) => p.nSells > 0 && p.qty <= p.bought * 0.02);
  const open = complete.filter((p) => !(p.nSells > 0 && p.qty <= p.bought * 0.02));
  for (const p of closed) { p.roi = p.costSold > 0 ? p.realized / p.costSold : null; p.hold = p.lastSell != null && p.firstBuy != null ? p.lastSell - p.firstBuy : null; }
  const wins = closed.filter((p) => p.realized > 0), losses = closed.filter((p) => p.realized <= 0);
  const rois = closed.map((p) => p.roi).filter((x) => x != null);
  const holds = closed.map((p) => p.hold).filter((x) => x != null);
  const okMints = new Set(complete.map((p) => p.mint));
  const realized = complete.reduce((a, p) => a + p.realized, 0);
  const grossWin = wins.reduce((a, p) => a + p.realized, 0);
  const topWin = wins.reduce((a, p) => Math.max(a, p.realized), 0);

  // periods: only when the history read really covers them
  const oldest = info.oldestTime ?? (events[0] && events[0].t) ?? null;
  const period = (d) => (info.complete || (oldest != null && oldest <= now - d * DAY) ? r4(sells.filter((s) => okMints.has(s.mint) && s.t >= now - d * DAY).reduce((a, s) => a + s.pnl, 0)) : null);
  const periods = { d7: period(7), d30: period(30), d90: period(90) };

  // early entries: needs the token's creation date (Jupiter)
  const created = info.created || {};
  let early = 0, earlyKnown = 0;
  for (const p of traded) { const c = created[p.mint]; if (c == null || p.firstBuy == null) continue; earlyKnown++; const dt = p.firstBuy - c; p.entryDelay = dt; if (dt >= -120 && dt <= 1800) early++; }

  // unrealized value of open positions (estimated: current price from Jupiter)
  const price = info.priceSol || {};
  let unrealized = 0, unrealizedKnown = 0;
  for (const p of open) { if (p.qty > 0 && price[p.mint] != null) { p.value = p.qty * price[p.mint]; p.unrealized = p.value - p.cost; unrealized += p.unrealized; unrealizedKnown++; } }

  const lastTrade = events.length ? events[events.length - 1].t : null;
  const spanDays = oldest != null ? Math.max(1 / 24, (now - oldest) / DAY) : null;
  const txPerDay = spanDays && info.txCount ? info.txCount / spanDays : null;
  const medHold = median(holds);
  const flags = [];
  if ((txPerDay != null && txPerDay > 300) || (medHold != null && medHold < 90 && closed.length >= 5)) flags.push({ key: 'bot', text: 'Comportement de bot probable (très haute fréquence ou détention de quelques secondes)' });
  const oneHit = grossWin > 0 && topWin / grossWin > 0.7 && wins.length >= 1;
  if (oneHit) flags.push({ key: 'onehit', text: 'Plus de 70 % des gains viennent d\'un seul token' });
  if (info.truncated) flags.push({ key: 'truncated', text: 'Historique partiel : seules les transactions les plus récentes ont été lues' });
  if (traded.length - complete.length > complete.length) flags.push({ key: 'incomplete', text: 'Majorité de positions incomplètes : statistiques peu représentatives' });

  // ---------- score out of 100 ----------
  const parts = [];
  const add = (key, label, max, v, detail) => parts.push({ key, label, max, points: v == null ? null : Math.round(clamp(v) * max * 10) / 10, detail });
  const medRoi = median(rois), winRate = closed.length ? wins.length / closed.length : null;
  const enough = closed.length >= 5;
  add('profit', 'Rentabilité historique', 25, !enough ? null : (realized <= 0 ? 0 : clamp(((medRoi ?? 0) + 0.2) / 1.2) * 0.6 + clamp(Math.log10(1 + realized) / Math.log10(51)) * 0.4) * (oneHit ? 0.5 : 1), enough ? `${realized >= 0 ? '+' : ''}${r4(realized)} SOL réalisés · ROI médian ${medRoi == null ? 'n/d' : `${(medRoi * 100).toFixed(0)} %`}` : null);
  add('regular', 'Régularité', 20, !enough ? null : clamp((winRate - 0.3) / 0.4) * clamp(closed.length / 15), enough ? `${(winRate * 100).toFixed(0)} % de positions gagnantes sur ${closed.length}` : null);
  add('early', 'Qualité des entrées précoces', 15, earlyKnown >= 3 ? clamp((early / earlyKnown) / 0.5) : null, earlyKnown >= 3 ? `${early} achats dans les 30 premières minutes sur ${earlyKnown} tokens datés` : null);
  add('sample', 'Transactions vérifiables', 10, closed.length ? clamp(Math.log10(closed.length / 5) / Math.log10(10) + 0.2) : 0, `${closed.length} positions clôturées et complètes`);
  const pv = [periods.d7, periods.d30, periods.d90].filter((x) => x != null);
  add('periods', 'Performance sur plusieurs périodes', 10, pv.length ? pv.filter((x) => x > 0).length / pv.length : null, pv.length ? `positif sur ${pv.filter((x) => x > 0).length} période(s) sur ${pv.length} couvertes` : null);
  const lossRois = losses.map((p) => p.roi).filter((x) => x != null);
  add('losses', 'Gestion des pertes', 10, !enough ? null : lossRois.length ? clamp((median(lossRois) + 1) / 0.8) : 1, enough ? (lossRois.length ? `perte médiane ${(median(lossRois) * 100).toFixed(0)} %` : 'aucune position perdante') : null);
  add('recent', 'Activité récente', 10, lastTrade == null ? 0 : clamp(1 - (now - lastTrade - 3 * DAY) / (27 * DAY)), lastTrade == null ? 'aucun trade' : `dernier trade il y a ${Math.max(0, Math.round((now - lastTrade) / 3600))} h`);
  const avail = parts.filter((p) => p.points != null);
  const max = avail.reduce((a, p) => a + p.max, 0);
  // A wallet is only "smart" if it actually makes money: activity alone must not lift the score.
  const isBot = flags.some((f) => f.key === 'bot');
  const quality = realized > 0 && (medRoi ?? 0) > 0 ? 1 : realized > 0 ? 0.75 : 0.5;
  let score = enough && max >= 60 ? Math.round((avail.reduce((a, p) => a + p.points, 0) / max) * 100 * quality) : null;
  if (score != null && isBot) score = Math.min(score, 50);
  const scoreNote = score == null ? null : [quality < 1 ? (realized > 0 ? 'score réduit de 25 % : ROI médian négatif' : 'score réduit de moitié : aucun profit réalisé') : null, isBot ? 'plafonné à 50 : comportement de bot' : null].filter(Boolean).join(' · ') || null;

  return {
    score, scoreNote, basis: max, parts, flags, enough,
    stats: {
      tokensBought: traded.length, closed: closed.length, open: open.length, incomplete: traded.length - complete.length,
      wins: wins.length, winRate: winRate == null ? null : r4(winRate), realized: r4(realized), roiAvg: rois.length ? r4(rois.reduce((a, b) => a + b, 0) / rois.length) : null, roiMedian: r4(medRoi),
      holdAvg: holds.length ? Math.round(holds.reduce((a, b) => a + b, 0) / holds.length) : null, holdMedian: medHold == null ? null : Math.round(medHold),
      early, earlyKnown, periods, unrealized: unrealizedKnown ? r4(unrealized) : null, unrealizedKnown, lastTrade, oldest, txPerDay: txPerDay == null ? null : Math.round(txPerDay),
    },
    positions: traded.sort((a, b) => Math.abs(b.realized) - Math.abs(a.realized) || (b.last || 0) - (a.last || 0)).slice(0, 40).map((p) => ({
      mint: p.mint, state: p.incomplete ? 'incomplete' : p.nSells > 0 && p.qty <= p.bought * 0.02 ? 'closed' : 'open', why: p.why,
      spent: r4(p.spent), proceeds: r4(p.proceeds), realized: p.incomplete ? null : r4(p.realized), roi: p.incomplete ? null : r4(p.roi), unrealized: r4(p.unrealized), value: r4(p.value),
      nBuys: p.nBuys, nSells: p.nSells, firstBuy: p.firstBuy, lastSell: p.lastSell, hold: p.hold ?? null, entryDelay: p.entryDelay ?? null,
    })),
  };
}

// ---------- 3. Helius: trade history, incremental ----------
const MAX_PAGES = 10; // 1 000 transactions = 100 credits at most for a first evaluation
async function fetchTrades(P, address, state, now) {
  const since = Math.floor(now - 90 * DAY);
  const fresh = [];
  let token = null, pages = 0, txCount = 0, reachedKnown = false, complete = false, oldestTime = null, newestSig = null;
  const maxPages = state ? 4 : MAX_PAGES; // updates read at most 400 new transactions
  while (pages < maxPages) {
    const res = await P.rpc('getTransactionsForAddress', [address, {
      transactionDetails: 'full', sortOrder: 'desc', limit: 100, encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized',
      filters: { status: 'succeeded', tokenAccounts: 'balanceChanged', blockTime: { gte: since } }, ...(token ? { paginationToken: token } : {}),
    }], { only: (e) => e.helius });
    pages++;
    const page = (res && res.data) || [];
    const parsed = [];
    for (const raw of page) {
      if (!raw || !raw.transaction) continue;
      const sig = raw.transaction.signatures[0];
      if (!newestSig) newestSig = sig;
      if (state && sig === state.newestSig) { reachedKnown = true; break; }
      const t = parseTx(raw, address); parsed.push(t); txCount++;
      if (t.time) oldestTime = t.time;
    }
    fresh.push(...extractTrades(parsed, address));
    token = (res && res.paginationToken) || null;
    if (reachedKnown) break;
    if (!token) { complete = true; break; }
  }
  return { fresh, pages, txCount, reachedKnown, complete, oldestTime, newestSig, truncated: !reachedKnown && !complete };
}

async function marketInfo(P, mints) {
  const created = {}, priceSol = {}, names = {};
  try {
    const j = await P.jupiterTokens([WSOL, ...mints.slice(0, 99)]);
    const sol = j[WSOL] && j[WSOL].usdPrice;
    for (const [id, t] of Object.entries(j)) {
      const c = Date.parse((t.firstPool && t.firstPool.createdAt) || t.createdAt || '');
      if (c) created[id] = c / 1000;
      if (sol && t.usdPrice != null) priceSol[id] = t.usdPrice / sol;
      names[id] = { symbol: t.symbol || null, name: t.name || null, icon: t.icon || null };
    }
  } catch { /* estimated data stays unavailable */ }
  return { created, priceSol, names };
}

async function budget(env) {
  const cap = Number(env.HELIUS_DAILY_BUDGET || 50000);
  const used = await usageToday();
  if (used != null && used >= cap) throw new ApiError('BUDGET', `Budget quotidien de crédits Helius atteint (${used} / ${cap}). Les analyses coûteuses reprennent demain, ou augmentez HELIUS_DAILY_BUDGET.`, 429);
}

const stateKey = (a) => `sw:w:v1:${a}`;

export async function evaluate(P, env, address) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  if (!P.hasHelius) throw new ApiError('NOT_CONFIGURED', 'L\'analyse des performances demande une clé Helius.', 501);
  if (labelOf(address)) throw new ApiError('INVALID', 'Cette adresse est un exchange ou un programme : pas un wallet de trading.', 400);
  await budget(env);
  const now = Date.now() / 1000;
  const prev = await cacheGet(stateKey(address));
  const before = P.meter.credits;
  const f = await fetchTrades(P, address, prev, now);
  const cut = now - 90 * DAY;
  const events = [...(prev ? prev.events : []), ...f.fresh].filter((e) => e.t == null || e.t >= cut).sort((a, b) => (a.t || 0) - (b.t || 0)).slice(-4000);
  const state = {
    at: Date.now(), address, events, newestSig: f.newestSig || (prev && prev.newestSig) || null,
    oldestTime: prev && prev.oldestTime != null ? Math.min(prev.oldestTime, f.oldestTime ?? Infinity) : f.oldestTime,
    complete: prev ? prev.complete : f.complete, truncated: prev ? (prev.truncated || (!f.reachedKnown && !f.complete)) : f.truncated,
    txCount: (prev ? prev.txCount : 0) + f.txCount,
  };
  await cacheSet(stateKey(address), state);
  const out = await detail(P, address, state);
  out.credits = P.meter.credits - before; out.incremental = !!prev; out.newTx = f.txCount;
  await saveSummary(address, state.at, out);
  return out;
}

async function saveSummary(address, at, out) {
  const s = out.stats;
  const summary = { address, at, score: out.score, enough: out.enough, flags: out.flags.map((x) => x.key), closed: s.closed, tokensBought: s.tokensBought, winRate: s.winRate, realized: s.realized, roiMedian: s.roiMedian, holdMedian: s.holdMedian, early: s.early, earlyKnown: s.earlyKnown, lastTrade: s.lastTrade, incomplete: s.incomplete, d7: s.periods.d7, d30: s.periods.d30 };
  await redisPipeline([
    ['HSET', 'mf:sw:sum', address, JSON.stringify(summary)],
    out.score != null ? ['ZADD', 'mf:sw:rank', out.score, address] : ['ZREM', 'mf:sw:rank', address],
  ]);
}

// Statistics from the stored trades: no Helius credit.
export async function detail(P, address, state) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  const st = state || await cacheGet(stateKey(address));
  if (!st) return { address, evaluated: false, estimate: 'Première évaluation : 10 crédits par 100 transactions des 90 derniers jours, 100 crédits au maximum.' };
  const mints = [...new Set(st.events.filter((e) => e.kind === 'buy').map((e) => e.mint))].reverse();
  const m = await marketInfo(P, mints);
  const perf = computePerf(st.events, { ...m, oldestTime: st.oldestTime, complete: st.complete, truncated: st.truncated, txCount: st.txCount });
  for (const p of perf.positions) Object.assign(p, m.names[p.mint] || {});
  if (!state) await saveSummary(address, st.at, perf); // keeps the ranking in line with the current scoring rules
  return { address, evaluated: true, at: st.at, txCount: st.txCount, complete: st.complete, truncated: st.truncated, windowDays: 90, ...perf,
    states: { realized: 'vérifié (swaps on-chain, en SOL, frais inclus)', unrealized: 'estimé (prix Jupiter actuel)', early: 'estimé (date de création Jupiter)' } };
}

// ---------- 4. candidates: early buyers of tokens that grew ----------
export async function discover(P, env, n = 8) {
  if (!P.hasHelius) throw new ApiError('NOT_CONFIGURED', 'La recherche de candidats demande une clé Helius.', 501);
  await budget(env);
  const u = await universe(P);
  const now = Date.now();
  const good = u.tokens.filter((t) => t.createdAt && now - t.createdAt >= 3600000 && now - t.createdAt <= 14 * 86400000 && (t.holders || 0) >= 500 && (t.liquidity || 0) >= 20000).sort((a, b) => (b.holders || 0) - (a.holders || 0));
  const done = await redisPipeline(good.map((t) => ['SISMEMBER', 'mf:sw:tok', t.mint]));
  if (!done) throw new ApiError('NOT_CONFIGURED', 'La recherche de candidats demande la base Redis.', 501);
  const todo = good.filter((_, i) => !done[i]).slice(0, Math.min(12, n));
  const before = P.meter.credits;
  const results = [];
  for (const t of todo) {
    let res;
    try { res = await P.rpc('getTransactionsForAddress', [t.mint, { transactionDetails: 'full', sortOrder: 'asc', limit: 100, encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized', filters: { status: 'succeeded' } }], { only: (e) => e.helius }); }
    catch (e) { results.push({ mint: t.mint, symbol: t.symbol, error: e.message }); continue; }
    const items = ((res && res.data) || []).filter((x) => x && x.transaction).map((raw) => parseTx(raw, t.mint));
    const creator = items[0] ? items[0].feePayer : null;
    const buyers = new Map();
    for (const tx of items) for (const [owner, ch] of Object.entries(tx.tokenChanges || {})) {
      if (ch[t.mint] > 0 && owner !== creator && owner !== t.dev && !labelOf(owner) && !buyers.has(owner)) buyers.set(owner, tx.time);
    }
    let kinds = {};
    try { kinds = await accountKinds(P, [...buyers.keys()].slice(0, 100)); } catch { /* keep unverified ones out */ }
    const wallets = [...buyers.keys()].filter((a) => kinds[a] && kinds[a].kind === 'wallet').slice(0, 60);
    await redisPipeline([
      ['SET', `mf:tok:early:${t.mint}`, JSON.stringify(wallets), 'EX', 14 * DAY], ['SADD', 'mf:sw:tok', t.mint],
      ...wallets.map((w) => ['ZINCRBY', 'mf:sw:cand', 1, w]),
    ]);
    results.push({ mint: t.mint, symbol: t.symbol, name: t.name, holders: t.holders, earlyBuyers: wallets.length });
  }
  return { processed: results, remaining: good.filter((_, i) => !done[i]).length - todo.length, eligible: good.length, credits: P.meter.credits - before };
}

export async function evaluateNext(P, env, n = 3) {
  const cand = await redisPipeline([['ZREVRANGE', 'mf:sw:cand', 0, 79, 'WITHSCORES']]);
  if (!cand) throw new ApiError('NOT_CONFIGURED', 'L\'évaluation demande la base Redis.', 501);
  const list = []; for (let i = 0; i + 1 < cand[0].length; i += 2) list.push([cand[0][i], Number(cand[0][i + 1])]);
  if (!list.length) return { evaluated: [], remaining: 0, credits: 0 };
  const has = await redisPipeline(list.map(([a]) => ['HEXISTS', 'mf:sw:sum', a]));
  const todo = list.filter((_, i) => !has[i]);
  const before = P.meter.credits;
  const evaluated = [];
  let done = 0;
  for (const [a, hits] of todo.slice(0, 16)) {
    if (done >= Math.min(4, n)) break;
    // 1-credit check first: 1 000 transactions in under two days is a high-frequency bot, not worth 100 credits
    try {
      const sigs = await P.rpc('getSignaturesForAddress', [a, { limit: 1000, commitment: 'finalized' }], { only: (e) => e.helius });
      const span = sigs && sigs.length === 1000 && sigs[999].blockTime ? Date.now() / 1000 - sigs[999].blockTime : null;
      if (span != null && span < 2 * DAY) {
        const perDay = Math.round(1000 / (span / DAY));
        await redisPipeline([['HSET', 'mf:sw:sum', a, JSON.stringify({ address: a, at: Date.now(), score: null, skipped: 'bot', txPerDay: perDay })], ['ZREM', 'mf:sw:rank', a]]);
        evaluated.push({ address: a, hits, skipped: 'bot', txPerDay: perDay, credits: 1 });
        continue;
      }
    } catch { /* evaluate normally */ }
    done++;
    try { const r = await evaluate(P, env, a); evaluated.push({ address: a, hits, score: r.score, closed: r.stats.closed, realized: r.stats.realized, flags: r.flags.map((f) => f.key), credits: r.credits }); }
    catch (e) { if (e.code === 'BUDGET') throw e; evaluated.push({ address: a, hits, error: e.message }); }
  }
  return { evaluated, remaining: Math.max(0, todo.length - evaluated.length), credits: P.meter.credits - before };
}

export async function list(P) {
  const r = await redisPipeline([['ZREVRANGE', 'mf:sw:rank', 0, 99], ['ZREVRANGE', 'mf:sw:cand', 0, 39, 'WITHSCORES'], ['HLEN', 'mf:sw:sum'], ['ZCARD', 'mf:sw:cand'], ['SCARD', 'mf:sw:tok']]);
  if (!r) return { persistent: false, ranked: [], candidates: [], evaluated: 0, candidatesTotal: 0, tokensScanned: 0 };
  const cands = []; for (let i = 0; i + 1 < r[1].length; i += 2) cands.push({ address: r[1][i], hits: Number(r[1][i + 1]) });
  const keys = [...new Set([...r[0], ...cands.map((c) => c.address)])];
  const sums = keys.length ? await redisPipeline([['HMGET', 'mf:sw:sum', ...keys]]) : [[]];
  const by = {}; keys.forEach((k, i) => { try { by[k] = sums[0][i] ? JSON.parse(sums[0][i]) : null; } catch { by[k] = null; } });
  return {
    persistent: true, evaluated: r[2], candidatesTotal: r[3], tokensScanned: r[4],
    ranked: r[0].map((a) => by[a]).filter(Boolean),
    candidates: cands.map((c) => ({ ...c, evaluated: !!by[c.address], score: by[c.address] ? by[c.address].score : null, enough: by[c.address] ? by[c.address].enough : null, skipped: by[c.address] ? by[c.address].skipped || null : null, txPerDay: by[c.address] ? by[c.address].txPerDay || null : null })),
    costs: { discover: '≈ 11 crédits par token analysé (8 tokens : ≈ 90 crédits)', evaluate: '10 crédits par 100 transactions des 90 derniers jours, 100 au maximum par wallet ; mise à jour ensuite : seulement les nouvelles transactions' },
  };
}
