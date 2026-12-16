// Turns a getTransaction(jsonParsed) result into the facts the app shows.
// Everything here is read from the transaction itself: no guess, no outside data.
import { LAMPORTS, WSOL, PROGRAMS, TOKEN_PROGRAMS, DEX_PROGRAMS, BRIDGE_PROGRAMS, labelOf } from './constants.js';

const num = (v) => (v == null ? 0 : Number(v));
const round = (v, d = 9) => Math.round(v * 10 ** d) / 10 ** d;

function rawToUi(raw, decimals) {
  if (raw == null || decimals == null) return null;
  const s = String(raw);
  if (decimals === 0) return Number(s);
  const neg = s.startsWith('-'); const digits = neg ? s.slice(1) : s;
  const p = digits.padStart(decimals + 1, '0');
  return Number((neg ? '-' : '') + p.slice(0, -decimals) + '.' + p.slice(-decimals));
}

export function parseTx(tx, focus) {
  if (!tx || !tx.transaction) return null;
  const msg = tx.transaction.message;
  const keyObjs = msg.accountKeys.map((k) => (typeof k === 'string' ? { pubkey: k } : k));
  const keys = keyObjs.map((k) => k.pubkey);
  const signers = keyObjs.filter((k) => k.signer).map((k) => k.pubkey);
  const meta = tx.meta || {};
  const fee = num(meta.fee) / LAMPORTS;
  const feePayer = keys[0];

  // token account → owner / mint / decimals, read from the balances the node recorded
  const tokAcc = {};
  for (const b of [...(meta.preTokenBalances || []), ...(meta.postTokenBalances || [])]) {
    const a = keys[b.accountIndex];
    if (a) tokAcc[a] = { owner: b.owner || null, mint: b.mint, decimals: b.uiTokenAmount ? b.uiTokenAmount.decimals : null };
  }

  // token accounts created or initialised inside this transaction (often closed before it ends, so absent
  // from the balances above): temporary wSOL accounts, new associated accounts. Map them to their owner.
  const acctOwner = {};
  for (const [a, v] of Object.entries(tokAcc)) if (v.owner) acctOwner[a] = v.owner;
  const scan = (ix) => {
    const p = ix && ix.parsed; if (!p || typeof p !== 'object') return;
    const i = p.info || {};
    if (/^initializeAccount/.test(p.type) && i.account && i.owner) { acctOwner[i.account] = acctOwner[i.account] || i.owner; if (i.mint && !tokAcc[i.account]) tokAcc[i.account] = { owner: i.owner, mint: i.mint, decimals: null }; }
    if (ix.program === 'spl-associated-token-account' && i.account && i.wallet) { acctOwner[i.account] = acctOwner[i.account] || i.wallet; if (i.mint && !tokAcc[i.account]) tokAcc[i.account] = { owner: i.wallet, mint: i.mint, decimals: null }; }
  };
  (msg.instructions || []).forEach(scan);
  for (const g of meta.innerInstructions || []) (g.instructions || []).forEach(scan);

  const all = [];
  (msg.instructions || []).forEach((ix, i) => all.push({ ix, outer: i, inner: false }));
  for (const g of meta.innerInstructions || []) for (const ix of g.instructions || []) all.push({ ix, outer: g.index, inner: true });

  const programs = new Set();
  const transfers = [];
  const createdMints = [];
  const authorityChanges = [];
  for (const { ix, inner } of all) {
    const pid = ix.programId;
    if (pid) programs.add(pid);
    const p = ix.parsed;
    if (!p || typeof p !== 'object') continue;
    const info = p.info || {};
    if (ix.program === 'system') {
      if ((p.type === 'transfer' || p.type === 'transferWithSeed') && num(info.lamports) > 0) {
        // SOL sent into a token account = wrapping into wSOL for that account's owner
        const owner = acctOwner[info.destination];
        const to = owner || info.destination;
        if (to === info.source) continue; // wrapping one's own SOL: not a transfer to someone else
        transfers.push({ from: info.source, to, amount: round(num(info.lamports) / LAMPORTS), asset: 'SOL', kind: 'transfer', inner, wrapped: !!owner || undefined });
      } else if ((p.type === 'createAccount' || p.type === 'createAccountWithSeed') && info.owner === '11111111111111111111111111111111' && num(info.lamports) > 0) {
        transfers.push({ from: info.source, to: info.newAccount, amount: round(num(info.lamports) / LAMPORTS), asset: 'SOL', kind: 'transfer', inner });
      }
      continue;
    }
    if (ix.program === 'spl-token' || TOKEN_PROGRAMS.has(pid)) {
      const t = p.type;
      if (t === 'transfer' || t === 'transferChecked') {
        const src = tokAcc[info.source] || {}, dst = tokAcc[info.destination] || {};
        const mint = info.mint || src.mint || dst.mint || null;
        const dec = info.tokenAmount ? info.tokenAmount.decimals : (src.decimals ?? dst.decimals);
        const amount = info.tokenAmount ? num(info.tokenAmount.uiAmountString ?? info.tokenAmount.uiAmount) : rawToUi(info.amount, dec);
        transfers.push({
          from: src.owner || acctOwner[info.source] || info.authority || info.multisigAuthority || info.source,
          to: dst.owner || acctOwner[info.destination] || info.destination,
          fromAccount: info.source, toAccount: info.destination,
          amount, asset: mint === WSOL ? 'SOL' : mint, wrapped: mint === WSOL, kind: 'transfer', inner,
        });
      } else if (t === 'mintTo' || t === 'mintToChecked') {
        const dst = tokAcc[info.account] || {};
        const dec = info.tokenAmount ? info.tokenAmount.decimals : dst.decimals;
        transfers.push({ from: null, to: dst.owner || info.account, amount: info.tokenAmount ? num(info.tokenAmount.uiAmountString) : rawToUi(info.amount, dec), asset: info.mint, kind: 'mint', inner, authority: info.mintAuthority });
      } else if (t === 'burn' || t === 'burnChecked') {
        const src = tokAcc[info.account] || {};
        const dec = info.tokenAmount ? info.tokenAmount.decimals : src.decimals;
        transfers.push({ from: src.owner || info.authority, to: null, amount: info.tokenAmount ? num(info.tokenAmount.uiAmountString) : rawToUi(info.amount, dec), asset: info.mint, kind: 'burn', inner });
      } else if (t === 'initializeMint' || t === 'initializeMint2') {
        createdMints.push({ mint: info.mint, mintAuthority: info.mintAuthority || null, freezeAuthority: info.freezeAuthority || null, decimals: info.decimals, program: pid });
      } else if (t === 'setAuthority') {
        authorityChanges.push({ account: info.mint || info.account, type: info.authorityType, from: info.authority || info.multisigAuthority || null, to: info.newAuthority || null });
      }
    }
  }

  // balance changes per owner, from pre/post balances (covers swaps where no plain transfer appears)
  const solChanges = {};
  (meta.postBalances || []).forEach((post, i) => {
    const d = num(post) - num((meta.preBalances || [])[i]);
    if (d !== 0) solChanges[keys[i]] = round(d / LAMPORTS);
  });
  const tokenChanges = {}; // owner -> mint -> delta
  const seen = new Map();
  for (const b of meta.preTokenBalances || []) seen.set(b.accountIndex, { owner: b.owner, mint: b.mint, pre: num(b.uiTokenAmount && b.uiTokenAmount.uiAmountString), post: 0 });
  for (const b of meta.postTokenBalances || []) {
    const e = seen.get(b.accountIndex) || { owner: b.owner, mint: b.mint, pre: 0, post: 0 };
    e.post = num(b.uiTokenAmount && b.uiTokenAmount.uiAmountString); e.owner = e.owner || b.owner; seen.set(b.accountIndex, e);
  }
  for (const e of seen.values()) {
    const d = e.post - e.pre;
    if (!e.owner || d === 0) continue;
    tokenChanges[e.owner] = tokenChanges[e.owner] || {};
    tokenChanges[e.owner][e.mint] = round((tokenChanges[e.owner][e.mint] || 0) + d);
  }

  const progList = [...programs];
  const hasDex = progList.some((p) => DEX_PROGRAMS.has(p));
  const hasBridge = progList.some((p) => BRIDGE_PROGRAMS.has(p));
  const launchpad = createdMints.length && programs.has('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P') ? 'Pump.fun' : null;

  let type = 'Interaction';
  let focusSol = null, focusTokens = null, trader = null, traderDelta = null;
  if (focus) {
    focusSol = solChanges[focus] ?? 0;
    if (focus === feePayer) focusSol = round(focusSol + fee); // fee shown separately
    focusTokens = tokenChanges[focus] || {};
    const wsol = focusTokens[WSOL] || 0;
    const solSide = focusSol + wsol;
    const tok = Object.entries(focusTokens).filter(([m]) => m !== WSOL);
    const focusIsMint = transfers.some((t) => t.asset === focus) || Object.values(tokenChanges).some((ch) => focus in ch);
    if (createdMints.some((c) => c.mint === focus) || (createdMints.length && signers.includes(focus))) type = 'Création de token';
    else if (focusIsMint && !(focus in tokenChanges)) {
      // the searched address is a token: describe the trade from the signer's side
      const d = (tokenChanges[feePayer] || {})[focus] || 0;
      type = hasDex ? (d > 0 ? 'Achat' : d < 0 ? 'Vente' : 'Swap') : 'Transfert du token';
      focusSol = null; focusTokens = null;
      trader = feePayer; traderDelta = d;
    }
    else if (hasDex && tok.length) {
      const up = tok.some(([, d]) => d > 0), down = tok.some(([, d]) => d < 0);
      type = up && !down && solSide < 0 ? 'Achat' : down && !up && solSide > 0 ? 'Vente' : 'Swap';
    } else if (hasDex && createdMints.length === 0 && transfers.some((t) => t.asset === focus)) type = 'Swap';
    else if (hasBridge) type = 'Bridge';
    else {
      const mine = transfers.filter((t) => t.from === focus || t.to === focus || t.asset === focus);
      if (mine.length) {
        const sol = mine.every((t) => t.asset === 'SOL');
        const out = mine.some((t) => t.from === focus);
        type = transfers.some((t) => t.asset === focus) && !mine.some((t) => t.from === focus || t.to === focus) ? 'Transfert du token'
          : sol ? (out ? 'Envoi SOL' : 'Réception SOL') : (out ? 'Envoi token' : 'Réception token');
      } else if (authorityChanges.length) type = 'Changement d\'autorité';
    }
  }

  return {
    signature: tx.transaction.signatures[0],
    slot: tx.slot,
    time: tx.blockTime || null,
    ok: !meta.err,
    fee: round(fee),
    feePayer,
    signers,
    programs: progList.filter((p) => PROGRAMS[p] && !['ComputeBudget111111111111111111111111111111'].includes(p)).map((p) => ({ id: p, name: PROGRAMS[p] })),
    unknownPrograms: progList.filter((p) => !PROGRAMS[p]).slice(0, 6),
    transfers: transfers.slice(0, 60),
    createdMints, authorityChanges, launchpad,
    type, focusSol, focusTokens, trader, traderDelta,
    tokenChanges: Object.fromEntries(Object.entries(tokenChanges).slice(0, 40)),
    labels: Object.fromEntries(keys.map((k) => [k, labelOf(k)]).filter(([, v]) => v)),
  };
}
