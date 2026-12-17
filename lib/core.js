// The operations the API exposes. Each one reads real data from the providers and says where it came from.
import { ApiError, mapLimit } from './rpc.js';
import { parseTx } from './parse.js';
import { labelOf, TOKEN_PROGRAMS, PROGRAMS, LAMPORTS, WSOL, SYSTEM, BRIDGE_PROGRAMS, DEX_PROGRAMS } from './constants.js';
import { cacheGet, cacheSet, cacheSetLocal, redisConfig, cachePing, usageRead } from './cache.js';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const B58MAP = Object.fromEntries([...B58].map((c, i) => [c, i]));
export function b58len(s) {
  if (!s || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(s)) return -1;
  const bytes = [0];
  for (const c of s) {
    let carry = B58MAP[c];
    for (let j = 0; j < bytes.length; j++) { carry += bytes[j] * 58; bytes[j] = carry & 0xff; carry >>= 8; }
    while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  let zeros = 0; for (const c of s) { if (c === '1') zeros++; else break; }
  const n = bytes.length + zeros - (bytes.length === 1 && bytes[0] === 0 ? 1 : 0);
  return n;
}
export const isAddress = (s) => typeof s === 'string' && s.length >= 32 && s.length <= 44 && b58len(s) === 32;
export const isSignature = (s) => typeof s === 'string' && s.length >= 64 && s.length <= 90 && b58len(s) === 64;

export function classify(q) {
  const s = String(q || '').trim();
  if (!s) return { kind: 'empty' };
  if (/^0x[0-9a-fA-F]{40}$/.test(s)) return { kind: 'evm', value: s };
  if (/^0x[0-9a-fA-F]{64}$/.test(s)) return { kind: 'evm-tx', value: s };
  if (/^(bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}$/.test(s) && !isAddress(s)) return { kind: 'btc', value: s };
  if (isSignature(s)) return { kind: 'signature', value: s };
  if (isAddress(s)) return { kind: 'address', value: s };
  return { kind: 'invalid', value: s };
}

// Solana now has version 1 transactions; rpc() raises this automatically if a node reports a newer one.
const TX_OPTS = { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed' };

async function getParsedTx(P, sig) {
  const cached = await cacheGet('tx:' + sig);
  if (cached) return cached;
  const tx = await P.rpc('getTransaction', [sig, TX_OPTS]);
  if (tx && tx.blockTime && Date.now() / 1000 - tx.blockTime > 120) await cacheSet('tx:' + sig, tx);
  return tx;
}

// ---------- token metadata (name / symbol) from the best available source ----------
export async function tokenMeta(P, mints) {
  const out = {};
  const want = [...new Set(mints)].filter(isAddress).slice(0, 100);
  if (!want.length) return out;
  // Jupiter first: free, and it also gives the holder count. Helius DAS (10 credits) only for what is still unnamed.
  try {
    const j = await P.jupiterTokens(want);
    for (const [id, t] of Object.entries(j)) out[id] = { name: t.name || null, symbol: t.symbol || null, image: t.icon || null, holderCount: t.holderCount ?? null, liquidity: t.liquidity ?? null, mcap: t.mcap ?? null, source: 'Jupiter', jup: t };
  } catch { /* try Helius below */ }
  const missing = want.filter((m) => !out[m] || !out[m].name);
  if (missing.length && P.hasHelius) {
    try {
      const assets = await P.rpc('getAssetBatch', { ids: missing }, { only: (e) => e.helius });
      for (const a of assets || []) if (a && a.id) {
        const m = (a.content && a.content.metadata) || {};
        if (m.name || m.symbol) out[a.id] = { name: m.name || null, symbol: m.symbol || null, image: (a.content && a.content.links && a.content.links.image) || null, source: 'Helius DAS' };
      }
    } catch { /* metadata stays unknown */ }
  }
  return out;
}

// ---------- detection ----------
export async function detect(P, q) {
  const c = classify(q);
  if (c.kind === 'empty') throw new ApiError('EMPTY', 'Collez une adresse, un CA ou une signature.', 400);
  if (c.kind === 'evm') return { input: c.value, valid: true, network: 'EVM (Ethereum, Base, BNB Chain…)', supported: false, type: 'evm-address', message: 'Adresse EVM reconnue. Ethereum, Base et BNB Chain ne sont pas encore pris en charge : seule Solana l\'est pour l\'instant.' };
  if (c.kind === 'evm-tx') return { input: c.value, valid: true, network: 'EVM', supported: false, type: 'evm-tx', message: 'Hash de transaction EVM reconnu. Les réseaux EVM ne sont pas encore pris en charge.' };
  if (c.kind === 'btc') return { input: c.value, valid: true, network: 'Bitcoin', supported: false, type: 'btc', message: 'Adresse Bitcoin reconnue. Ce réseau n\'est pas pris en charge.' };
  if (c.kind === 'invalid') return { input: c.value, valid: false, supported: false, type: 'invalid', message: 'Format non reconnu : ce n\'est ni une adresse Solana (32 octets en base58), ni une signature, ni une adresse EVM.' };

  if (c.kind === 'signature') {
    const st = await P.rpc('getSignatureStatuses', [[c.value], { searchTransactionHistory: true }]);
    const s = st && st.value && st.value[0];
    return { input: c.value, valid: true, network: 'Solana', supported: true, type: 'signature', exists: !!s, status: s ? (s.err ? 'échouée' : s.confirmationStatus) : null,
      message: s ? null : 'Signature valide, mais aucune transaction trouvée sur Solana mainnet.' };
  }

  const addr = c.value;
  const label = labelOf(addr);
  const info = await P.rpc('getAccountInfo', [addr, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const v = info && info.value;
  const base = { input: addr, valid: true, network: 'Solana', supported: true, label };
  if (!v) return { ...base, type: label && label.kind === 'exchange' ? 'exchange' : 'wallet', accountExists: false, message: 'Aucun compte actif à cette adresse (wallet vide, fermé ou jamais utilisé). L\'historique peut quand même exister.' };
  const owner = v.owner;
  const parsed = v.data && v.data.parsed;
  if (TOKEN_PROGRAMS.has(owner) && parsed && parsed.type === 'mint') {
    const meta = (await tokenMeta(P, [addr]))[addr] || {};
    const ext = tokenExtMeta(parsed.info);
    return { ...base, type: 'token', program: PROGRAMS[owner], name: meta.name || ext.name || null, symbol: meta.symbol || ext.symbol || null, image: meta.image || null };
  }
  if (TOKEN_PROGRAMS.has(owner) && parsed && parsed.type === 'account') {
    return { ...base, type: 'token-account', owner: parsed.info.owner, mint: parsed.info.mint, message: 'C\'est un compte de token : il appartient au wallet indiqué. L\'analyse porte sur ce wallet.' };
  }
  if (v.executable) return { ...base, type: 'program', programName: PROGRAMS[addr] || null, message: 'C\'est un programme (contrat). L\'analyse montre son activité récente, pas celle d\'une personne.' };
  if (label && label.kind === 'exchange') return { ...base, type: 'exchange', lamports: v.lamports };
  if (owner === SYSTEM) return { ...base, type: 'wallet', accountExists: true, balance: v.lamports / LAMPORTS };
  return { ...base, type: 'program-account', ownerProgram: owner, ownerProgramName: PROGRAMS[owner] || null, message: 'Ce compte appartient à un programme (pool, bonding curve, coffre…). Ce n\'est pas un wallet personnel.' };
}

function tokenExtMeta(info) {
  const ext = (info && info.extensions) || [];
  const m = ext.find((e) => e.extension === 'tokenMetadata');
  return m && m.state ? { name: m.state.name, symbol: m.state.symbol } : {};
}

// ---------- token ----------
export async function token(P, mint) {
  if (!isAddress(mint)) throw new ApiError('INVALID', 'Adresse de token invalide.', 400);
  const info = await P.rpc('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const v = info && info.value;
  const parsed = v && v.data && v.data.parsed;
  if (!v || !TOKEN_PROGRAMS.has(v.owner) || !parsed || parsed.type !== 'mint') throw new ApiError('TOKEN_NOT_FOUND', 'Token introuvable : cette adresse n\'est pas un mint de token Solana.', 404);
  const mi = parsed.info;
  const decimals = mi.decimals;
  const supply = Number(mi.supply) / 10 ** decimals;
  const metaAll = await tokenMeta(P, [mint]);
  const meta = metaAll[mint] || {};
  const ext = tokenExtMeta(mi);
  const notes = [];

  let holders = [], holdersError = null;
  try {
    const largest = await P.rpc('getTokenLargestAccounts', [mint, { commitment: 'confirmed' }]);
    const accs = (largest && largest.value) || [];
    const accInfo = accs.length ? await P.rpc('getMultipleAccounts', [accs.map((a) => a.address), { encoding: 'jsonParsed' }]) : { value: [] };
    const owners = accInfo.value.map((x) => x && x.data && x.data.parsed && x.data.parsed.info && x.data.parsed.info.owner);
    const uniq = [...new Set(owners.filter(Boolean))];
    const ownerInfo = uniq.length ? await P.rpc('getMultipleAccounts', [uniq, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]) : { value: [] };
    const ownerProg = Object.fromEntries(uniq.map((o, i) => [o, ownerInfo.value[i] ? ownerInfo.value[i].owner : null]));
    holders = accs.map((a, i) => {
      const o = owners[i];
      const prog = o ? ownerProg[o] : null;
      const amount = Number(a.uiAmountString ?? a.uiAmount ?? 0);
      return { tokenAccount: a.address, owner: o || null, amount, share: supply > 0 ? amount / supply : null,
        ownerKind: !o ? 'inconnu' : labelOf(o) ? labelOf(o).kind : prog && prog !== SYSTEM ? 'programme' : 'wallet',
        ownerProgram: prog && prog !== SYSTEM ? (PROGRAMS[prog] || prog) : null, label: o ? labelOf(o) : null };
    });
  } catch (e) { holdersError = e.message; }

  let holderCount = null, holderSource = null;
  if (meta.holderCount != null) { holderCount = meta.holderCount; holderSource = 'Jupiter'; }

  const jup = meta.jup || {};
  return {
    mint, program: PROGRAMS[v.owner], decimals, supply,
    name: meta.name || ext.name || null, symbol: meta.symbol || ext.symbol || null, image: meta.image || null, metaSource: meta.source || (ext.name ? 'Extension Token-2022' : null),
    mintAuthority: mi.mintAuthority || null, freezeAuthority: mi.freezeAuthority || null,
    mintAuthorityLabel: mi.mintAuthority ? labelOf(mi.mintAuthority) : null,
    holderCount, holderSource, holders, holdersError,
    launchpad: jup.launchpad || null, jupDev: jup.dev || null,
    notes,
  };
}

// ---------- signatures (paging backwards in time) ----------
export async function signatures(P, address, { before, until, limit = 1000 } = {}) {
  const opts = { limit: Math.min(1000, Math.max(1, limit)), commitment: 'confirmed' };
  if (before) opts.before = before;
  if (until) opts.until = until;
  const list = await P.rpc('getSignaturesForAddress', [address, opts]);
  return (list || []).map((s) => ({ signature: s.signature, time: s.blockTime || null, ok: !s.err, slot: s.slot }));
}

// Birth date of wallets for 1 credit each: the 1 000 most recent signatures. Fewer than 1 000 means the
// last one is the very first transaction (exact). Otherwise we only know the wallet existed before `before`.
export async function ages(P, addresses) {
  const list = [...new Set(addresses.filter(isAddress))].slice(0, 30);
  if (!P.hasHelius) return { method: 'unavailable', reason: 'L\'âge des wallets demande un historique complet (clé Helius).', ages: {} };
  const out = {};
  await mapLimit(list, 4, async (a) => {
    const c = await cacheGet('age:v2:' + a);
    if (c) { out[a] = c; return; }
    try {
      const l = await P.rpc('getSignaturesForAddress', [a, { limit: 1000, commitment: 'finalized' }], { only: (e) => e.helius });
      const last = l && l.length ? l[l.length - 1] : null;
      if (!last) out[a] = { empty: true };
      else if (l.length < 1000 && last.blockTime) { out[a] = { exact: true, time: last.blockTime, sig: last.signature, count: l.length, last: l[0].blockTime || null }; await cacheSet('age:v2:' + a, out[a]); }
      else out[a] = { exact: false, before: last.blockTime || null, count: l.length };
    } catch (e) { out[a] = { error: e.message }; }
  });
  return { method: 'signatures', ages: out };
}

// How far back the provider keeps history. Free public nodes only keep the last day or two;
// archive providers (Helius…) answer 0. Cached for 10 minutes per server instance.
let retention = null;
export async function historyStart(P) {
  if (P.hasHelius) return null; // archive provider: full history
  if (retention && Date.now() - retention.at < 600_000) return retention.value;
  let value = null;
  try {
    const slot = await P.rpc('minimumLedgerSlot', []);
    if (typeof slot === 'number' && slot > 100_000) {
      let time = null;
      for (let s = slot; s < slot + 50 && time == null; s += 10) { try { time = await P.rpc('getBlockTime', [s]); } catch { /* skipped slot */ } }
      value = { slot, time };
    }
  } catch { value = null; }
  retention = { at: Date.now(), value };
  return value;
}

// Walk back to the first transaction of an address. Bounded per call; the client continues with the cursor.
export async function origin(P, address, { before, pages = 4 } = {}) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  let cursor = before || undefined, scanned = 0, last = [], newest = null, reachedStart = false;
  const started = Date.now();
  for (let p = 0; p < Math.min(pages, 10); p++) {
    const page = await signatures(P, address, { before: cursor, limit: 1000 });
    if (!newest && page.length) newest = page[0];
    scanned += page.length;
    if (page.length) { last = page; cursor = page[page.length - 1].signature; }
    if (page.length < 1000) { reachedStart = true; break; }
    if (Date.now() - started > 25000) break;
  }
  const oldest = last.length ? last[last.length - 1] : null;
  // with a provider that only keeps recent history, "no older signature" may just be the edge of its storage
  const limitedFrom = reachedStart ? await historyStart(P) : null;
  return { address, reachedStart, limitedFrom, scanned, cursor, newest, oldest, oldestPage: reachedStart ? last.slice(-60).reverse() : [] };
}

// ---------- first funding: Helius chronological history ----------
// getTransactionsForAddress with sortOrder "asc" reads a wallet from its very first transaction,
// whatever its size: 10 credits per 100 full transactions (10 minimum). We read 25, then 75 more
// only if nothing was found (20 credits at most), check with 1 credit that nothing older exists,
// and keep the result in the cache: the first funding of a wallet never changes.
const FF_DUST_SOL = 0.001;
const STABLES = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);

function inflowsOf(t, address) {
  const out = [];
  for (const tr of t.transfers || []) {
    if (tr.to !== address || !tr.from || tr.from === address) continue;
    if (tr.kind !== 'transfer') continue;
    if (tr.asset === 'SOL') { if (tr.amount > FF_DUST_SOL) out.push(tr); }
    else if (tr.amount > 0 && !(STABLES.has(tr.asset) && tr.amount < 0.01)) out.push(tr);
  }
  return out;
}

function fundingKind(t, tr) {
  const l = labelOf(tr.from);
  if (l && l.kind === 'exchange') return `Retrait d'exchange (${l.name})`;
  if (t.programs.some((p) => BRIDGE_PROGRAMS.has(p.id))) return 'Arrivée via un bridge';
  if (t.programs.some((p) => DEX_PROGRAMS.has(p.id))) return tr.asset === 'SOL' ? 'SOL reçu lors d\'un swap' : 'Token reçu lors d\'un swap';
  if (t.signers.includes(tr.from)) return tr.asset === 'SOL' ? 'Transfert de SOL' : 'Transfert de token';
  return tr.asset === 'SOL' ? 'SOL reçu (transaction d\'un tiers)' : 'Token reçu (transaction d\'un tiers)';
}

export async function firstFunding(P, address) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  const key = 'ff:v1:' + address;
  const cached = await cacheGet(key);
  if (cached) return { ...cached, cached: true };
  if (!P.hasHelius) return { address, method: 'unavailable', reason: 'La lecture chronologique demande une clé Helius.' };

  const only = { only: (e) => e.helius };
  const req = (limit, paginationToken) => [address, {
    transactionDetails: 'full', sortOrder: 'asc', limit, encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized',
    filters: { status: 'succeeded', tokenAccounts: 'balanceChanged' }, ...(paginationToken ? { paginationToken } : {}),
  }];
  const items = [];
  let token = null, calls = 0, credits = 0;
  for (const limit of [25, 75]) {
    let res;
    try { res = await P.rpc('getTransactionsForAddress', req(limit, token), only); }
    catch (e) {
      if (calls === 0) return { address, method: 'unavailable', reason: `Lecture chronologique Helius impossible : ${e.message}`, code: e.code };
      break;
    }
    calls++;
    const page = Array.isArray(res) ? res : (res && (res.data || res.transactions)) || [];
    token = res && !Array.isArray(res) ? res.paginationToken || null : null;
    credits += Math.max(10, Math.ceil(page.length / 100) * 10);
    for (const raw of page) {
      if (!raw || !raw.transaction) continue;
      const sig = raw.transaction.signatures && raw.transaction.signatures[0];
      if (sig) cacheSetLocal('tx:' + sig, raw);
      items.push(parseTx(raw, address));
    }
    if (items.some((t) => inflowsOf(t, address).length) || !token) break;
  }
  if (!items.length) {
    return { address, method: 'helius-asc', empty: true, scanned: 0, complete: true, credits, funding: null, sol: null, token: null, first: [],
      note: 'Aucune transaction réussie pour cette adresse.' };
  }

  let sol = null, tok = null;
  for (const t of items) {
    for (const tr of inflowsOf(t, address)) {
      const f = { from: tr.from, amount: tr.amount, asset: tr.asset, sig: t.signature, time: t.time, kind: fundingKind(t, tr), label: labelOf(tr.from), wrapped: !!tr.wrapped };
      if (tr.asset === 'SOL' && !sol) sol = f;
      if (tr.asset !== 'SOL' && !tok) tok = f;
    }
    if (sol && tok) break;
  }
  // a wallet needs SOL to act: the first SOL inflow is the funding; a token inflow is used only when no SOL was found
  const funding = sol || tok || null;

  // cross-check (1 credit): no successful signature older than the first one we read
  let verified = null;
  try {
    const older = await P.rpc('getSignaturesForAddress', [address, { before: items[0].signature, limit: 5, commitment: 'finalized' }], only);
    credits += 1;
    verified = !(older || []).some((s) => !s.err);
  } catch { verified = null; }

  const out = {
    address, method: 'helius-asc', scanned: items.length, complete: !token, verified, credits, calls,
    firstTx: { sig: items[0].signature, time: items[0].time },
    funding, sol, token: tok,
    first: items.slice(0, 25),
    note: funding ? null : `Aucune entrée de SOL (> ${FF_DUST_SOL} SOL) ni de token dans les ${items.length} premières transactions${token ? '' : ' (tout l\'historique)'}.`,
  };
  await cacheSet(key, out);
  return out;
}

// ---------- parsed history ----------
export async function parseMany(P, sigs, focus) {
  const res = await mapLimit(sigs, P.concurrency, (s) => getParsedTx(P, s));
  const items = [], errors = [];
  res.forEach((r, i) => {
    if (r.ok && r.value) items.push(parseTx(r.value, focus));
    else errors.push({ signature: sigs[i], error: r.ok ? 'Transaction introuvable (trop ancienne pour ce fournisseur ?)' : r.error.message, code: r.ok ? 'NOT_FOUND' : r.error.code });
  });
  return { items, errors };
}

// With Helius, one getTransactionsForAddress call returns up to 100 decoded transactions for 10 credits
// (instead of 1 credit per transaction). The cursor is then Helius' pagination token ("slot:position").
async function historyHelius(P, address, token, limit) {
  const res = await P.rpc('getTransactionsForAddress', [address, {
    transactionDetails: 'full', sortOrder: 'desc', limit, encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'confirmed',
    ...(token ? { paginationToken: token } : {}),
  }], { only: (e) => e.helius });
  const page = (res && res.data) || [];
  const items = page.filter((x) => x && x.transaction).map((raw) => parseTx(raw, address));
  const cursor = (res && res.paginationToken) || null;
  return { address, items, errors: [], cursor, done: !cursor, limitedFrom: null, via: 'helius' };
}

// First transactions of an address in chronological order (token creation, early buyers): 10 credits per 100.
export async function firstTxs(P, address, limit = 40) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  if (!P.hasHelius) return { address, method: 'unavailable' };
  const key = `first:v1:${address}:${limit}`;
  const cached = await cacheGet(key);
  if (cached) return { ...cached, cached: true };
  let res;
  try {
    res = await P.rpc('getTransactionsForAddress', [address, { transactionDetails: 'full', sortOrder: 'asc', limit, encoding: 'jsonParsed', maxSupportedTransactionVersion: 1, commitment: 'finalized', filters: { status: 'succeeded' } }], { only: (e) => e.helius });
  } catch (e) { return { address, method: 'unavailable', reason: e.message }; }
  const items = ((res && res.data) || []).filter((x) => x && x.transaction).map((raw) => parseTx(raw, address));
  const out = { address, method: 'helius-asc', items, complete: !(res && res.paginationToken) };
  if (items.length >= limit) await cacheSet(key, out); // the first N transactions never change once N exist
  return out;
}

export async function history(P, address, { before, limit = 50 } = {}) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  const isToken = !!before && before.includes(':');
  if (P.hasHelius && (!before || isToken)) {
    try { return await historyHelius(P, address, before || null, Math.min(100, limit)); }
    catch (e) { if (isToken) throw e; /* first page: fall back to the standard method below */ }
  } else if (isToken) throw new ApiError('BAD_REQUEST', 'Curseur Helius reçu sans fournisseur Helius.', 400);
  const sigs = await signatures(P, address, { before, limit: Math.min(100, limit) });
  const { items, errors } = await parseMany(P, sigs.map((s) => s.signature), address);
  const done = sigs.length < Math.min(100, limit);
  return { address, items, errors, cursor: sigs.length ? sigs[sigs.length - 1].signature : null, done, limitedFrom: done ? await historyStart(P) : null };
}

// ---------- wallet ----------
export async function wallet(P, address) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  const [bal, t1, t2] = await Promise.all([
    P.rpc('getBalance', [address, { commitment: 'confirmed' }]),
    P.rpc('getTokenAccountsByOwner', [address, { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }, { encoding: 'jsonParsed' }]).catch((e) => ({ error: e.message })),
    P.rpc('getTokenAccountsByOwner', [address, { programId: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' }, { encoding: 'jsonParsed' }]).catch((e) => ({ error: e.message })),
  ]);
  const holdings = [];
  for (const r of [t1, t2]) for (const a of (r && r.value) || []) {
    const i = a.account.data.parsed.info;
    const amt = Number(i.tokenAmount.uiAmountString);
    if (amt > 0) holdings.push({ mint: i.mint, amount: amt, tokenAccount: a.pubkey });
  }
  holdings.sort((a, b) => b.amount - a.amount);
  const meta = await tokenMeta(P, holdings.slice(0, 60).map((h) => h.mint));
  for (const h of holdings) { const m = meta[h.mint]; if (m) { h.name = m.name; h.symbol = m.symbol; } }
  return { address, balance: (bal && bal.value != null ? bal.value : bal) / LAMPORTS, holdings: holdings.slice(0, 200), holdingsCount: holdings.length, label: labelOf(address),
    holdingsError: (t1 && t1.error) || (t2 && t2.error) || null };
}

// ---------- what kind of account each address is (wallet, program account, program, empty) ----------
export async function accountKinds(P, addrs) {
  const list = [...new Set(addrs)].filter(isAddress).slice(0, 100);
  const out = {};
  if (!list.length) return out;
  const r = await P.rpc('getMultipleAccounts', [list, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]);
  (r && r.value || []).forEach((v, i) => {
    const a = list[i];
    const l = labelOf(a);
    out[a] = !v ? { kind: l ? l.kind : 'wallet', exists: false }
      : v.executable ? { kind: 'program', name: PROGRAMS[a] || null }
      : v.owner === SYSTEM ? { kind: l && l.kind === 'exchange' ? 'exchange' : 'wallet', exists: true }
      : { kind: 'program-account', ownerProgram: v.owner, ownerProgramName: PROGRAMS[v.owner] || null };
  });
  return out;
}

// ---------- monitoring: new transactions since a known signature ----------
export async function watch(P, address, until) {
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  const sigs = await signatures(P, address, { until: until || undefined, limit: until ? 50 : 1 });
  if (!until) return { address, latest: sigs[0] ? sigs[0].signature : null, items: [] };
  const { items, errors } = await parseMany(P, sigs.slice(0, 20).map((s) => s.signature), address);
  return { address, latest: sigs[0] ? sigs[0].signature : until, items, errors, more: sigs.length > 20 };
}

export async function status(P, env) {
  const hs = await historyStart(P);
  return {
    historyFrom: hs ? hs.time : null,
    network: 'Solana mainnet',
    providers: P.endpoints.map((e) => e.name),
    helius: P.hasHelius,
    customRpc: !!env.SOLANA_RPC_URL,
    onlyPublic: P.onlyPublic,
    cache: redisConfig(env) ? ((await cachePing()) ? 'Upstash Redis' : 'Upstash Redis configuré mais injoignable (cache mémoire utilisé)') : 'mémoire (non persistante)',
    limits: P.onlyPublic ? `RPC public gratuit : historique limité${hs && hs.time ? ` aux transactions depuis le ${new Date(hs.time * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}, pas de liste des holders. Ajoutez HELIUS_API_KEY pour l'historique complet.` : null,
  };
}

// ---------- Helius credit usage ----------
export const FEATURES = {
  detect: 'Détection du type d\'adresse', token: 'Fiche du token et holders', wallet: 'Solde et tokens détenus', history: 'Historique des transactions',
  first: 'Création du token et premiers acheteurs', firstfund: 'Premier financement', ages: 'Âge des wallets liés', compare: 'Comparaison de deux devs', devlinks: 'Empreinte du dev et devs liés', launches: 'Autres lancements depuis une source', pastlaunches: 'Anciens tokens d\'un dev (retours vers la source)', pathtrace: 'Suivi d\'un chemin', wmints: 'Tokens tradés par un wallet', fpbatch: 'Empreintes de plusieurs tokens', masters: 'Autres tokens du dev : wallet principal', maxscan: 'Autres tokens du dev : vérification', upchain: 'Max : anciens wallets du dev', createdby: 'Max : wallets recréés par le dev', origin: 'Remontée page par page (ancienne méthode)', parse: 'Décodage par signature',
  tokens: 'Noms des tokens', webhook: 'Live Tracking : transactions reçues', webhooksync: 'Live Tracking : synchronisation du webhook', kinds: 'Types de comptes', watch: 'Watchlist', status: 'État des fournisseurs',
};
export const COSTS = [
  { feature: 'Détection d\'une adresse', cost: '1 crédit', detail: '1 lecture de compte ; nom du token via Jupiter (gratuit), Helius DAS (+10) seulement s\'il est inconnu de Jupiter' },
  { feature: 'Fiche d\'un token', cost: '~4 crédits', detail: 'compte, 20 plus gros holders et leurs propriétaires ; nom et nombre de holders via Jupiter' },
  { feature: 'Création d\'un token + premiers acheteurs', cost: '10 crédits, puis 0', detail: '40 premières transactions en ordre chronologique ; gardé en cache' },
  { feature: 'Premier financement d\'un wallet', cost: '11 crédits (21 max), puis 0', detail: 'gardé en cache : il ne change jamais' },
  { feature: 'Autres tokens du dev (par défaut)', cost: '≈ 300 à 900 crédits', detail: 'wallet principal du dev (≈ 50 à 100), 500 de ses transactions, 20 tokens vérifiés (10 crédits chacun, ≈ 30 de plus pour ceux achetés au lancement)' },
  { feature: 'Enquête Max', cost: 'Standard + ≈ 4 000 à 25 000 crédits', detail: 'estimation, non mesurée sur tous les cas : tout l\'historique des wallets du dev (10 000 transactions au plus par wallet), ses anciens wallets, 300 tokens vérifiés, 80 wallets financés et les chaînes de wallets jetables qui en partent, les acheteurs des 10 premières secondes de 24 lancements, jusqu\'à 3 tours ; 15 à 45 minutes. Les crédits dépensés s\'affichent en direct.' },
  { feature: 'Empreinte du dev', cost: '≈ 100 à 200 crédits, puis 0', detail: 'chaîne de camouflage jusqu\'à la source (11 crédits par wallet), destinations après le lancement ; gardée dans la base et comparée à tous les tokens déjà analysés' },
  { feature: 'Âge d\'un wallet', cost: '1 crédit, puis 0', detail: 'date de la première transaction ; exacte jusqu\'à 1 000 transactions, sinon premier financement (11 crédits)' },
  { feature: 'Historique', cost: '10 crédits par 100 transactions', detail: 'au lieu de 100 crédits avec la méthode standard' },
  { feature: 'Solde et tokens d\'un wallet', cost: '3 à 13 crédits', detail: 'solde, comptes de tokens, noms' },
  { feature: 'Enquête Rapide', cost: '~60 crédits', detail: 'estimation' },
      { feature: 'Enquête Standard', cost: '≈ 500 à 1 100 crédits', detail: 'créateur (500 tx), chaîne de financement jusqu\'au bout (6 niveaux au plus), âge de 80 wallets liés au plus, 15 wallets de moins de 7 jours analysés sur 4 niveaux, premier financement des 12 plus gros holders et des 12 premiers acheteurs ; « Continuer la traque » ajoute jusqu\'à environ 700 crédits par passage' },
    { feature: 'Enquête Approfondie', cost: '≈ 1 500 à 4 000 crédits', detail: 'estimation non mesurée : créateur (2 000 tx), chaîne sur 6 niveaux, âge de 300 wallets au plus, 50 wallets récents analysés sur 8 niveaux' },
  { feature: 'Live Tracking', cost: '1 crédit par transaction reçue', detail: '+100 crédits à chaque modification de la liste surveillée ; 50 wallets maximum' },
  { feature: 'Watchlist (page ouverte)', cost: '1 crédit par vérification', detail: '+1 par nouvelle transaction détectée ; toutes les 30 s par adresse' },
];
export async function usage(P, env) {
  const u = await usageRead();
  const quota = Number(env.HELIUS_MONTHLY_CREDITS || 1000000);
  const total = Object.values(u.features).reduce((a, f) => a + f.credits, 0);
  const calls = Object.values(u.features).reduce((a, f) => a + f.calls, 0);
  return {
    helius: P.hasHelius, month: u.month, persistent: u.persistent, quota, measured: total, calls, remainingEstimate: Math.max(0, quota - total),
    features: Object.entries(u.features).map(([k, v]) => ({ key: k, label: FEATURES[k] || k, ...v })).sort((a, b) => b.credits - a.credits),
    days: u.days, costs: COSTS,
    note: 'Crédits mesurés par MemeForensic d\'après les tarifs publiés par Helius, depuis l\'activation du compteur. Le solde officiel est dans le tableau de bord Helius.',
  };
}
