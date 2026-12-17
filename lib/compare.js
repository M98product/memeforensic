// Compares the developer wallets of two tokens: funding chains, direct transfers between the two sides,
// wallets present in both chains, and counterparties both sides paid or were paid by. Facts only, each with its
// transaction; a shared counterparty is a lead, not proof that the same person controls both wallets.
import { ApiError } from './rpc.js';
import { isAddress, firstTxs, firstFunding, history, accountKinds } from './core.js';
import { labelOf } from './constants.js';

const DUST = 0.001;
const REAL = 0.1; // average SOL per transaction below which a counterparty looks like fees or tips

async function creatorOf(P, mint) {
  const f = await firstTxs(P, mint, 10);
  const ct = (f.items || []).find((t) => (t.createdMints || []).some((c) => c.mint === mint));
  if (!ct) return null;
  return { dev: ct.feePayer, sig: ct.signature, time: ct.time, launchpad: ct.launchpad || null };
}

async function chainOf(P, dev, max) {
  const chain = [], seen = new Set([dev]);
  let cur = dev, stop = null;
  for (let i = 0; i < max; i++) {
    const ff = await firstFunding(P, cur);
    const g = ff && ff.funding;
    if (!g) { stop = ff && ff.method === 'unavailable' ? 'indisponible' : 'aucun financement plus ancien'; break; }
    const label = g.label || labelOf(g.from);
    chain.push({ wallet: cur, funder: g.from, amount: g.amount, asset: g.asset, time: g.time, sig: g.sig, label: label ? label.name : null });
    if (label) { stop = label.kind === 'exchange' ? `exchange (${label.name})` : label.name; break; }
    if (seen.has(g.from)) { stop = 'boucle'; break; }
    seen.add(g.from); cur = g.from;
  }
  if (!stop && chain.length >= max) stop = 'limite de profondeur';
  return { chain, stop };
}

async function txsOf(P, addr, pages) {
  const items = [];
  let cursor = null;
  for (let p = 0; p < pages; p++) {
    const r = await history(P, addr, { before: cursor || undefined, limit: 100 });
    items.push(...r.items);
    if (r.done || !r.cursor) return { items, complete: true };
    cursor = r.cursor;
  }
  return { items, complete: false };
}

function flows(items, own) {
  const m = new Map();
  for (const t of items) {
    if (!t.ok) continue;
    for (const tr of t.transfers || []) {
      if (tr.kind !== 'transfer' || !tr.from || !tr.to || tr.from === tr.to) continue;
      if (tr.asset === 'SOL' && tr.amount <= DUST) continue;
      const out = own.has(tr.from), inn = own.has(tr.to);
      if (out === inn) continue;
      const o = out ? tr.to : tr.from;
      const x = m.get(o) || { addr: o, out: 0, in: 0, n: 0, tokens: 0, sigs: [], first: Infinity, last: 0, via: new Set() };
      if (tr.asset === 'SOL') { if (out) x.out += tr.amount; else x.in += tr.amount; } else x.tokens++;
      if (!x.sigs.includes(t.signature)) { x.sigs.push(t.signature); x.n++; }
      x.via.add(out ? tr.from : tr.to);
      if (t.time) { x.first = Math.min(x.first, t.time); x.last = Math.max(x.last, t.time); }
      m.set(o, x);
    }
  }
  return m;
}

async function side(P, mint, opts) {
  const c = await creatorOf(P, mint);
  if (!c) return { mint, error: 'Transaction de création introuvable.' };
  const { chain, stop } = await chainOf(P, c.dev, opts.chain);
  const own = new Set([c.dev, ...chain.map((x) => x.funder).filter((a) => !labelOf(a))]);
  const devH = await txsOf(P, c.dev, opts.pages);
  const items = [...devH.items];
  for (const a of own) if (a !== c.dev) items.push(...(await txsOf(P, a, 1)).items);
  return { mint, ...c, chain, stop, own, items, devComplete: devH.complete, scanned: items.length };
}

export async function compare(P, mintA, mintB, { pages = 4, chain = 8 } = {}) {
  if (!isAddress(mintA) || !isAddress(mintB)) throw new ApiError('INVALID', 'Deux adresses de token valides sont nécessaires.', 400);
  if (!P.hasHelius) throw new ApiError('NEEDS_KEY', 'La comparaison demande l\'historique complet (clé Helius).', 501);
  const [A, B] = await Promise.all([side(P, mintA, { pages, chain }), side(P, mintB, { pages, chain })]);
  if (A.error || B.error) return { a: A.error ? A : { mint: A.mint, dev: A.dev }, b: B.error ? B : { mint: B.mint, dev: B.dev }, error: A.error || B.error };

  // 1. same wallet on both sides (dev or funding chain)
  const shared = [...A.own].filter((x) => B.own.has(x)).map((x) => ({ addr: x, roleA: x === A.dev ? 'créateur' : `financeur niveau ${A.chain.findIndex((c) => c.funder === x) + 1}`, roleB: x === B.dev ? 'créateur' : `financeur niveau ${B.chain.findIndex((c) => c.funder === x) + 1}` }));
  // same exchange at the top of both chains
  const topA = A.chain.length && A.chain[A.chain.length - 1].label, topB = B.chain.length && B.chain[B.chain.length - 1].label;

  // 2. direct transfers between the two sides
  const direct = [], seenSig = new Set();
  for (const t of [...A.items, ...B.items]) {
    if (!t.ok || seenSig.has(t.signature)) continue;
    for (const tr of t.transfers || []) {
      if (tr.kind !== 'transfer' || !tr.from || !tr.to || (tr.asset === 'SOL' && tr.amount <= DUST)) continue;
      const ab = A.own.has(tr.from) && B.own.has(tr.to), ba = B.own.has(tr.from) && A.own.has(tr.to);
      if ((ab || ba) && !(A.own.has(tr.from) && B.own.has(tr.from))) { direct.push({ from: tr.from, to: tr.to, dir: ab ? 'A→B' : 'B→A', amount: tr.amount, asset: tr.asset, time: t.time, sig: t.signature }); seenSig.add(t.signature); }
    }
  }

  // 3. counterparties both sides exchanged real amounts with
  const fa = flows(A.items, A.own), fb = flows(B.items, B.own);
  const both = [...fa.keys()].filter((x) => fb.has(x) && !A.own.has(x) && !B.own.has(x));
  const kinds = both.length ? await accountKinds(P, both.slice(0, 100)) : {};
  const real = (x) => x.tokens > 0 || (x.in + x.out) / (x.n || 1) >= REAL;
  const common = both.filter((x) => { const k = kinds[x]; return (!k || k.kind === 'wallet') && !(labelOf(x) && labelOf(x).kind === 'program'); })
    .map((x) => ({ addr: x, label: labelOf(x) ? labelOf(x).name : null, a: fa.get(x), b: fb.get(x) }))
    .filter((x) => real(x.a) && real(x.b))
    .map((x) => {
      const pick = (y) => ({ sentToIt: +y.out.toFixed(4), receivedFromIt: +y.in.toFixed(4), tokenTransfers: y.tokens, tx: y.n, by: [...y.via], first: y.first === Infinity ? null : y.first, last: y.last || null, sigs: y.sigs.slice(0, 3) });
      return { addr: x.addr, label: x.label, a: pick(x.a), b: pick(x.b) };
    })
    .sort((p, q) => (q.a.sentToIt + q.a.receivedFromIt + q.b.sentToIt + q.b.receivedFromIt) - (p.a.sentToIt + p.a.receivedFromIt + p.b.sentToIt + p.b.receivedFromIt));
  const ignored = both.length - common.length;

  const pub = (S) => ({ mint: S.mint, dev: S.dev, created: S.time, creationSig: S.sig, launchpad: S.launchpad, chain: S.chain, chainStop: S.stop, scanned: S.scanned, devHistoryComplete: S.devComplete });
  return { a: pub(A), b: pub(B), sharedWallets: shared, sameExchangeTop: topA && topA === topB ? topA : null, direct, common: common.slice(0, 40), commonIgnored: ignored, credits: P.meter.credits };
}
