// MemeForensic — client. Every number on screen comes from an /api call made during this investigation.
// Steps are shown as they really run; nothing is simulated.

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nm = (x, n = 28) => { const t = String(x ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const short = (a, n = 4) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : '—');
const SOLSCAN = { tx: (s) => `https://solscan.io/tx/${s}`, account: (a) => `https://solscan.io/account/${a}`, token: (a) => `https://solscan.io/token/${a}` };
const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 4 });
const nfc = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 2 });
const fmt = (n) => (n == null || Number.isNaN(n) ? '—' : Math.abs(n) >= 1e6 ? nfc.format(n) : Math.abs(n) > 0 && Math.abs(n) < 0.0001 ? n.toExponential(2) : nf.format(n));
const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(x < 0.01 ? 2 : 1)} %`);
const dt = (t) => (t ? new Date(t * 1000) : null);
const fDate = (t) => (t ? dt(t).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fTime = (t) => (t ? dt(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const fDT = (t) => (t ? `${fDate(t)} ${fTime(t)}` : '—');
const store = {
  get(k, d) { try { const v = localStorage.getItem('mf:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('mf:' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

class AppError extends Error { constructor(code, message) { super(message); this.code = code; } }
class Cancelled extends Error {}

async function api(op, params = {}) {
  const u = new URL(`/api/${op}`, location.origin);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v);
  let r;
  for (let i = 0; i < 2; i++) {
    try { r = await fetch(u, { headers: { accept: 'application/json' } }); } catch { r = null; }
    if (r && ![502, 503, 504].includes(r.status)) break;
    if (i === 0) await new Promise((ok) => setTimeout(ok, 1500));
  }
  if (!r) throw new AppError('NETWORK', 'Le serveur MemeForensic ne répond pas. Vérifiez votre connexion.');
  let j;
  try { j = await r.json(); } catch { throw new AppError('API', `Réponse invalide du serveur (HTTP ${r.status}). L'API n'est peut-être pas déployée.`); }
  if (!j.ok) throw new AppError(j.error && j.error.code, (j.error && j.error.message) || 'Erreur inconnue.');
  return j.data;
}

const DUST = 0.001;
const KNOWN = { EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC', Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT', So11111111111111111111111111111111111111112: 'wSOL' };
const STABLE_DUST = 0.01;
const isDust = (tr) => (tr.asset === 'SOL' && tr.amount <= DUST) || ((tr.asset === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' || tr.asset === 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB') && tr.amount < STABLE_DUST);

// ---------------------------------------------------------------- settings
const DEPTH = {
  quick: { name: 'Rapide', originPages: 4, walletTx: 50, creatorTx: 100, cascade: 0, cascadeTx: 0, walletOrigin: 2 },
  standard: { name: 'Standard', originPages: 20, walletTx: 300, creatorTx: 500, cascade: 5, siblings: 4, ring2: 0, fresh: 15, ageChecks: 80, levels: 4, cascadeTx: 200, walletOrigin: 5, chain: 6, holders: 12, early: 12, hunt: { pages: 5, cand: 20, masters: 1, devs: 0 } },
  max: { name: 'Max', originPages: 20, walletTx: 300, creatorTx: 500, cascade: 5, siblings: 4, ring2: 0, fresh: 15, ageChecks: 80, levels: 4, cascadeTx: 200, walletOrigin: 5, chain: 6, holders: 12, early: 12, max: true, hunt: { pages: 100, cand: 300, masters: 3, devs: 30, up: 6, upPages: 30, paid: 80 } },
  deep: { name: 'Approfondie', originPages: 100, walletTx: 1000, creatorTx: 2000, cascade: 10, siblings: 10, ring2: 6, fresh: 50, ageChecks: 300, levels: 8, cascadeTx: 500, walletOrigin: 20, chain: 12, holders: 20, early: 25, hunt: { pages: 10, cand: 40, masters: 2, devs: 2 } },
};

// ---------------------------------------------------------------- state
let S = null;
function fresh(q) {
  return {
    run: (S ? S.run : 0) + 1, q, det: null, mode: null, target: null, depth: DEPTH[$('#depth').value] || DEPTH.standard,
    token: null, tokenErr: null, creation: null, early: [],
    txIndex: new Map(), labels: new Map(), kinds: {}, lists: new Map(), W: new Map(), related: new Map(), meta: {},
    steps: [], tab: 'overview', trace: { funding: null, out: null, path: null, busy: false }, busyMore: false, txFocus: null,
    started: Date.now(), finished: false,
  };
}
const alive = (run) => { if (!S || S.run !== run) throw new Cancelled(); };

function W(addr) {
  if (!S.W.has(addr)) S.W.set(addr, { addr, roles: new Set(), info: null, infoErr: null, scanned: 0, histDone: false, cursor: null, origin: null, analyzed: false, created: [] });
  return S.W.get(addr);
}
function role(addr, r) { if (addr) W(addr).roles.add(r); }

// ---------------- wallet age: only wallets younger than 7 days are counted and followed
const WEEK = 7 * 86400;
const hasHelius = () => !!(window.__mfStatus && window.__mfStatus.helius);
const mainWallet = () => (S.mode === 'token' ? (S.creation && S.creation.feePayer) || null : S.mode === 'wallet' ? S.target : null);
// reference date: the creation of the analyzed token, or the moment of the investigation for a wallet
const refTime = () => (S.mode === 'token' && S.creation && S.creation.time) || Math.floor(S.started / 1000);
function birthOf(a) {
  const w = S.W.get(a);
  if (!w) return null;
  const o = w.origin;
  if (o && o.method === 'helius' && o.oldest && o.oldest.time) return { exact: true, time: o.oldest.time, sig: o.oldest.sig };
  return w.birth || null;
}
// 'fresh' (first transaction less than 7 days before the reference date), 'old', or null when not established
function ageState(a) {
  const b = birthOf(a);
  if (!b) return null;
  const cut = refTime() - WEEK;
  if (b.exact) return b.time >= cut ? 'fresh' : 'old';
  return b.before && b.before < cut ? 'old' : null;
}
// counted = the analyzed creator/wallet itself, or a wallet whose age is established and under 7 days.
// Without full history (no Helius key) ages cannot be established: nothing is filtered, and the page says so.
function counted(a) { if (a === mainWallet()) return true; if (!hasHelius()) return true; return ageState(a) === 'fresh'; }
// Wallets above the creator in its funding chain: where an earlier address of the same person would be. Any age.
function upstream() {
  const set = new Set(); let cur = mainWallet();
  for (let i = 0; cur && i < 10; i++) { const f = S.W.get(cur) && S.W.get(cur).origin && S.W.get(cur).origin.funder; if (!f || f.partial || set.has(f.funder) || labelKind(f.funder)) break; set.add(f.funder); cur = f.funder; }
  return set;
}
const relCounted = (a) => counted(a) || upstream().has(a);
async function fetchAges(list, run) {
  const need = [...new Set(list)].filter((a) => a && !birthOf(a));
  for (let i = 0; i < need.length; i += 25) {
    let r = null;
    try { r = await api('ages', { addresses: need.slice(i, i + 25).join(',') }); alive(run); } catch (e) { if (e instanceof Cancelled) throw e; continue; }
    for (const [a, v] of Object.entries((r && r.ages) || {})) if (v && (v.exact || v.before)) W(a).birth = v;
  }
  S.ageV = (S.ageV || 0) + 1;
}
function agePill(a) {
  if (a === mainWallet()) return '';
  const b = birthOf(a), s = ageState(a);
  if (s === 'fresh') return `<span class="pill age-f" title="Première transaction le ${fDT(b.time)}">moins de 7 jours</span>`;
  if (s === 'old') return `<span class="pill age-o" title="${b.exact ? `Première transaction le ${fDT(b.time)}` : `Existait déjà le ${fDT(b.before)}`}">plus de 7 jours · non compté</span>`;
  return hasHelius() ? '<span class="pill age-u" title="Âge du wallet non établi">âge non vérifié · non compté</span>' : '';
}

// ---------------------------------------------------------------- steps (real progress)
function step(label) {
  const s = { label, state: 'run', detail: '', t0: Date.now() };
  S.steps.push(s); renderSteps();
  const run = S.run;
  return {
    update(d) { if (S.run !== run) return; s.detail = d; renderSteps(); },
    done(d) { if (S.run !== run) return; s.state = 'ok'; if (d != null) s.detail = d; s.t1 = Date.now(); renderSteps(); render(); },
    warn(d) { if (S.run !== run) return; s.state = 'warn'; s.detail = d; s.t1 = Date.now(); renderSteps(); render(); },
    fail(e) { if (S.run !== run) return; s.state = 'err'; s.detail = e && e.message ? e.message : String(e); s.t1 = Date.now(); renderSteps(); render(); },
  };
}
function renderSteps() {
  if (!S) return;
  const icon = { run: '<i class="spin"></i>', ok: '<i class="ok">✓</i>', warn: '<i class="wa">!</i>', err: '<i class="er">×</i>' };
  $('#steps').innerHTML = S.steps.map((s) => `<li class="${s.state}">${icon[s.state]}<span>${ico(pickIco(STEP_ICO, s.label) || 'flag')}${esc(s.label)}</span><em>${esc(s.detail)}</em></li>`).join('');
  const running = S.steps.filter((s) => s.state === 'run').length;
  const errs = S.steps.filter((s) => s.state === 'err').length;
  $('#progTitle').textContent = S.finished ? (errs ? `Analyse terminée avec ${errs} erreur${errs > 1 ? 's' : ''}` : 'Analyse terminée') : running ? 'Analyse en cours…' : 'Analyse en cours';
  $('#progMeta').textContent = `${S.steps.filter((s) => s.state !== 'run').length}/${S.steps.length} étapes · ${Math.round((Date.now() - S.started) / 1000)} s`;
}

// ---------------------------------------------------------------- data helpers
function indexTx(t) {
  if (!t || S.txIndex.has(t.signature)) return;
  S.txIndex.set(t.signature, t);
  for (const [a, l] of Object.entries(t.labels || {})) if (!S.labels.has(a)) S.labels.set(a, l);
}
function addTxs(focus, items) {
  if (!S.lists.has(focus)) S.lists.set(focus, { items: [], cursor: null, done: false, sigs: new Set() });
  const L = S.lists.get(focus);
  for (const t of items) {
    if (!t) continue;
    indexTx(t);
    if (!L.sigs.has(t.signature)) { L.sigs.add(t.signature); L.items.push(t); }
  }
  L.items.sort((a, b) => (b.time || 0) - (a.time || 0));
  return L;
}

async function fetchHistory(addr, max, run, st) {
  let L = S.lists.get(addr);
  let cursor = L ? L.cursor : null;
  let got = L ? L.items.length : 0, errors = 0;
  while (got < max) {
    alive(run);
    // with Helius a call costs 10 credits for up to 100 transactions: ask for full pages
    const chunk = window.__mfStatus && window.__mfStatus.helius ? 100 : 50;
    const d = await api('history', { address: addr, before: cursor, limit: Math.min(chunk, Math.max(1, max - got)) });
    alive(run);
    L = addTxs(addr, d.items);
    L.cursor = d.cursor; L.done = d.done && !d.limitedFrom; L.limitedFrom = d.limitedFrom || null; cursor = d.cursor;
    got = L.items.length; errors += d.errors.length;
    W(addr).scanned = got; W(addr).histDone = d.done && !d.limitedFrom; W(addr).histLimited = d.done && d.limitedFrom ? d.limitedFrom : null;
    if (st) st.update(`${got} transaction${got > 1 ? 's' : ''} récupérée${got > 1 ? 's' : ''}${errors ? ` · ${errors} illisible${errors > 1 ? 's' : ''}` : ''}`);
    render();
    if (d.done || !d.cursor) break;
  }
  return { got, errors, done: L ? L.done : true, limited: L ? L.limitedFrom : null };
}

// First transactions of an address: walks back to the start (bounded), parses the oldest ones.
async function findOrigin(addr, maxPages, run, st, parseCount = 12) {
  let cursor = null, scanned = 0, pages = 0, res = null;
  while (pages < maxPages) {
    alive(run);
    const n = Math.min(4, maxPages - pages);
    res = await api('origin', { address: addr, before: cursor, pages: n });
    alive(run);
    pages += n; scanned += res.scanned; cursor = res.cursor;
    if (st) st.update(`${fmt(scanned)} signatures parcourues${res.reachedStart ? ' · début atteint' : '…'}`);
    if (res.reachedStart || !res.cursor || res.scanned === 0) break;
  }
  const limited = res && res.reachedStart && res.limitedFrom ? res.limitedFrom : null;
  // reached = we really saw the start; with a short-history provider we only saw the start of its storage
  const out = { reached: !!(res && res.reachedStart) && !limited, providerEdge: !!limited, limitedFrom: limited, scanned, oldest: res && res.oldest, first: [] };
  if (res && res.reachedStart && res.oldestPage.length) {
    const sigs = res.oldestPage.slice(0, parseCount).map((s) => s.signature);
    const p = await api('parse', { sigs: sigs.join(','), focus: addr });
    alive(run);
    const bySig = new Map(p.items.map((t) => [t.signature, t]));
    out.first = sigs.map((s) => bySig.get(s)).filter(Boolean);
    for (const t of out.first) indexTx(t);
  }
  return out;
}

// First funding: Helius chronological history first (fixed cost, any wallet size), page walk as fallback.
async function walletOrigin(addr, pages, run, st) {
  let ff = null;
  try { ff = await api('firstfund', { address: addr }); alive(run); }
  catch (e) { if (e instanceof Cancelled) throw e; ff = { method: 'unavailable', reason: e.message }; }
  if (ff && ff.method === 'helius-asc') {
    for (const t of ff.first || []) indexTx(t);
    const g = ff.funding;
    const f = g ? { funder: g.from, amount: g.amount, asset: g.asset, sig: g.sig, time: g.time, kind: g.kind, label: g.label || null } : null;
    if (f && f.label && !S.labels.has(f.funder)) S.labels.set(f.funder, f.label);
    return { reached: true, providerEdge: false, scanned: ff.scanned, oldest: ff.firstTx, first: ff.first || [], funder: f, ff, method: 'helius' };
  }
  const o = await findOrigin(addr, pages, run, st, 12);
  const f = o.reached || o.providerEdge ? funderFrom(addr, o.first) : null;
  if (f && o.providerEdge) f.partial = true;
  return { ...o, funder: f, method: 'pages', ffReason: ff && ff.reason };
}
const fundAmt = (f) => `${fmt(f.amount)} ${f.asset && f.asset !== 'SOL' ? tokName(f.asset) : 'SOL'}`;
function originMessage(o, addr) {
  const f = o.funder;
  if (o.method === 'helius') {
    if (o.ff.empty) return ['warn', 'Aucune transaction réussie pour cette adresse.'];
    if (f) return ['done', `Premier financement : ${fundAmt(f)} depuis ${short(f.funder)} le ${fDT(f.time)} · ${f.kind}${o.ff.verified ? ' · vérifié : rien de plus ancien' : ''}`];
    return ['warn', `${o.ff.note} Premier financement non identifié : l'historique lu est incomplet pour cette question.`];
  }
  if (o.providerEdge) return ['warn', `Le fournisseur ne garde l'historique que depuis le ${fDT(o.limitedFrom.time)}.${f ? ` Plus ancien financement visible : ${fundAmt(f)} depuis ${short(f.funder)} le ${fDate(f.time)} — ce n'est peut-être pas le premier.` : ''} Une clé Helius donne l'historique complet.`];
  if (!o.reached) return ['warn', `Début de l'historique non atteint (plus de ${fmt(o.scanned)} transactions). Augmentez la profondeur pour aller plus loin.`];
  return ['done', f ? `Premier financement : ${fundAmt(f)} depuis ${short(f.funder)} le ${fDate(f.time)}` : `${fmt(o.scanned)} transactions au total · aucun transfert SOL entrant dans les premières transactions`];
}

function funderFrom(addr, firstTxs) {
  for (const t of firstTxs) {
    // ignore dust (≤ 0.001 SOL): spam and address-poisoning transfers are not funding
    const tr = t.transfers.find((x) => x.to === addr && x.asset === 'SOL' && x.from && x.from !== addr && x.amount > DUST);
    if (tr) return { funder: tr.from, amount: tr.amount, sig: t.signature, time: t.time };
  }
  return null;
}

async function analyzeWallet(addr, { tx, origin, run, label }) {
  const w = W(addr);
  const st = step(`${label} : solde et tokens détenus`);
  try { w.info = await api('wallet', { address: addr }); alive(run); st.done(`${fmt(w.info.balance)} SOL · ${w.info.holdingsCount} token${w.info.holdingsCount > 1 ? 's' : ''} détenu${w.info.holdingsCount > 1 ? 's' : ''}`); }
  catch (e) { if (e instanceof Cancelled) throw e; w.infoErr = e.message; st.fail(e); }

  if (origin) {
    const so = step(`${label} : première transaction et premier financement`);
    try {
      const o = await walletOrigin(addr, origin, run, so);
      const f = o.funder;
      w.origin = o;
      if (f) { role(f.funder, 'Financeur initial'); W(f.funder).fundedFirst = (W(f.funder).fundedFirst || new Set()).add(addr); }
      const [state, msg] = originMessage(o, addr);
      if (state === 'warn') so.warn(msg); else so.done(msg);
    } catch (e) { if (e instanceof Cancelled) throw e; w.origin = { error: e.message }; so.fail(e); }
  }

  if (tx) {
    const sh = step(`${label} : historique des transactions`);
    try {
      const r = await fetchHistory(addr, tx, run, sh);
      sh.done(`${r.got} transaction${r.got > 1 ? 's' : ''} analysée${r.got > 1 ? 's' : ''}${r.done ? ' (historique complet)' : r.limited ? ` (tout ce que le fournisseur garde, depuis le ${fDT(r.limited.time)})` : ' (les plus récentes)'}`);
    } catch (e) { if (e instanceof Cancelled) throw e; sh.fail(e); }
  }
  w.analyzed = true;
  collectCreated(addr);
  render();
}

function collectCreated(addr) {
  const L = S.lists.get(addr);
  const txs = [...(L ? L.items : [])];
  const o = W(addr).origin; if (o && o.first) txs.push(...o.first);
  for (const t of txs) for (const c of t.createdMints || []) {
    if (!t.signers.includes(addr)) continue;
    if (!S.related.has(c.mint)) S.related.set(c.mint, { mint: c.mint, creator: addr, sig: t.signature, time: t.time, launchpad: t.launchpad, mintAuthority: c.mintAuthority, freezeAuthority: c.freezeAuthority, feePayer: t.feePayer });
  }
}

// Which discovered addresses are personal wallets and which are pools / program accounts.
async function classifyAddrs(list, run) {
  const want = [...new Set(list)].filter((a) => a && !S.kinds[a]).slice(0, 300);
  for (let i = 0; i < want.length; i += 100) {
    const d = await api('kinds', { addresses: want.slice(i, i + 100).join(',') });
    alive(run);
    Object.assign(S.kinds, d.kinds);
  }
}
const isProgramish = (a) => { const k = S.kinds[a]; return !!k && (k.kind === 'program' || k.kind === 'program-account'); };
const kindText = (a) => { const k = S.kinds[a]; if (!k) return null; return k.kind === 'program-account' ? `compte de programme${k.ownerProgramName ? ` (${k.ownerProgramName})` : ''}` : k.kind === 'program' ? 'programme' : k.kind === 'wallet' ? 'wallet' : k.kind; };

async function enrichTokens(run) {
  const seen = new Map();
  for (const e of edges()) for (const m of Object.keys(e.tokens)) if (!KNOWN[m]) seen.set(m, (seen.get(m) || 0) + 1);
  const fromEdges = [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m).slice(0, 150);
  const need = [...new Set([...S.related.keys(), ...fromEdges])].filter((m) => !S.meta[m]);
  if (!need.length) return;
  for (let i = 0; i < need.length; i += 100) {
    const d = await api('tokens', { mints: need.slice(i, i + 100).join(',') });
    alive(run);
    Object.assign(S.meta, d.tokens);
    for (const m of need.slice(i, i + 100)) if (!S.meta[m]) S.meta[m] = { name: null, symbol: null };
  }
}

// ---------------------------------------------------------------- investigation
async function investigate(q, { push = true } = {}) {
  q = q.trim();
  if (!q) return;
  S = fresh(q);
  const run = S.run;
  $('#inv').hidden = false; $('#intro').hidden = true;
  document.body.classList.add('has-inv');
  $('#progress').open = true;
  if (push) history.pushState({ q }, '', `?q=${encodeURIComponent(q)}`);
  saveRecent(q);
  setTab('overview');
  render();

  const two = q.split(/[\s,;]+/).filter((x) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x));
  if (two.length === 2) { await runCompare(two[0], two[1], run); if (S && S.run === run) finish(); return; }
  try {
    const sd = step('Vérification du format et détection du type');
    let det;
    try { det = await api('detect', { q }); alive(run); }
    catch (e) { if (e instanceof Cancelled) return; sd.fail(e); finish(); return; }
    S.det = det;
    if (!det.valid) { sd.fail(new Error(det.message)); finish(); return; }
    if (!det.supported) { sd.warn(det.message); finish(); return; }
    sd.done(typeLabel(det));

    if (det.type === 'token-account') {
      step('Compte de token détecté').done(`Analyse du wallet propriétaire ${short(det.owner)}`);
      S.redirect = { from: q, to: det.owner };
      await runWallet(det.owner, run, 'wallet');
    } else if (det.type === 'token') await runToken(det.input, run);
    else if (det.type === 'signature') await runSignature(det.input, run);
    else if (det.type === 'wallet' || det.type === 'exchange') await runWallet(det.input, run, det.type);
    else await runProgram(det.input, run);
  } catch (e) {
    if (e instanceof Cancelled) return;
    step('Erreur inattendue').fail(e);
  }
  if (S && S.run === run) finish();
}

function finish() { S.finished = true; renderSteps(); render(); setTimeout(() => { if (S && S.finished && !S.steps.some((s) => s.state === 'err')) $('#progress').open = false; }, 1500); }

// ---------------------------------------------------------------- dev fingerprint and links between devs
async function runDevLinks(mint, run) {
  if (!hasHelius()) return;
  const st = step('Empreinte du dev et recherche des autres tokens du même dev');
  try {
    S.dl = await api('devlinks', { mint }); alive(run);
    const n = (S.dl.matches || []).filter((m) => m.score >= 60).length;
    st.done(S.dl.fp ? `${n ? `${n} token${n > 1 ? 's' : ''} du même dev probable` : 'aucun autre token avec les mêmes traces'} parmi ${S.dl.indexSize} tokens déjà analysés` : (S.dl.reason || 'empreinte indisponible'));
  } catch (e) { if (e instanceof Cancelled) throw e; S.dl = { error: e.message }; st.fail(e); }
  render();
}
// Other tokens of the dev (every depth except Rapide). Max runs the whole reasoning to the end and takes a long time:
//  1. main wallet: finances the source and buys the token at launch;
//  2. older wallets: who financed the main wallet, level after level;
//  3. every token these wallets bought (whole history in Max); bought within a minute of creation = candidate;
//  4. each candidate verified by the funding of its dev (confirmed / probable);
//  5. recreated wallets: every wallet the dev's wallets paid, and the tokens those wallets created;
//  6. the other tokens created by each dev wallet found.
async function runMax(mint, run) {
  const H = S.depth.hunt;
  if (!H || !hasHelius()) return;
  const deep = !!S.depth.max;
  const M = S.max = { state: 'run', mint, master: null, masters: [], rows: [], wallets: [], buyers: [], exits: [], note: null, scanned: 0, credits: 0, deep, rounds: 0, t0: Date.now() };
  const fp = S.dl && S.dl.fp;
  const tag = deep ? 'Max' : 'Autres tokens du dev';
  // Helius allows a limited number of requests per second: when it refuses, the search waits and tries again
  const WAIT = [5, 12, 25, 45];
  const call = async (op, params) => {
    for (let i = 0; ; i++) {
      try { const r = await api(op, params); alive(run); M.credits += r.credits || 0; return r; }
      catch (e) { alive(run); if (e instanceof Cancelled || !/limite le nombre|RATE_LIMITED/.test(`${e.message} ${e.code}`) || i >= WAIT.length) throw e; M.waits = (M.waits || 0) + 1; M.pause = WAIT[i]; render(); await new Promise((ok) => setTimeout(ok, WAIT[i] * 1000)); alive(run); M.pause = 0; }
    }
  };
  const soft = async (fn) => { try { return await fn(); } catch (e) { if (e instanceof Cancelled) throw e; M.failed = (M.failed || 0) + 1; M.lastErr = e.message; return null; } };
  const pl = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
  const addW = (w, kind, role, why, sig) => { if (!w || M.wallets.some((x) => x.w === w)) return false; M.wallets.push({ w, kind, role, why, sig, round: M.rounds }); return true; };
  if (!fp) { M.state = 'done'; M.note = 'Empreinte du dev indisponible : la recherche ne peut pas démarrer.'; return; }
  const src = fp.source && fp.source.kind !== 'exchange' ? fp.source.addr : null;
  const known = () => new Set([src, fp.dev, ...M.wallets.map((x) => x.w)].filter(Boolean));
  const stopNote = !fp.source ? 'Source des fonds du dev non identifiée : son wallet principal ne peut pas être cherché.' : `Les fonds du dev viennent de ${fp.source.label} : la piste on-chain s'arrête à l'exchange, pas de wallet principal à chercher.`;
  // 1. main wallet
  if (!src) { M.note = stopNote; if (!deep) { M.state = 'done'; return; } }
  else {
    const s1 = step(`${tag} : wallet principal du dev (finance la source et achète au lancement)`);
    try {
      const r = await call('masters', { source: src, mint, pages: deep ? 10 : 3 });
      M.earlyBuyers = r.earlyBuyers;
      if (!r.masters.length) { M.note = `Aucun des ${r.funders} wallets qui financent la source ne figure parmi les ${r.earlyBuyers} acheteurs des 5 premières minutes du token : wallet principal non identifié.`; s1.warn(M.note); if (!deep) { M.state = 'done'; return; } }
      else {
        M.masters = r.masters.slice(0, H.masters); M.master = M.masters[0];
        for (const m of M.masters) addW(m.w, 'main', 'Wallet principal', `a envoyé ${fmt(m.sent)} SOL à la source et acheté ce token ${m.delay <= 0 ? 'dans la seconde' : `${m.delay} s`} après sa création`, m.buySig);
        s1.done(`${M.masters.map((m) => short(m.w)).join(', ')} : a envoyé ${fmt(M.master.sent)} SOL à la source et acheté ${M.master.delay <= 0 ? 'dans la seconde' : `${M.master.delay} s`} après la création`);
      }
    } catch (e) { if (e instanceof Cancelled) throw e; M.note = e.message; s1.fail(e); if (!deep) { M.state = 'done'; return; } }
  }
  render();
  const queue = M.masters.map((m) => ({ w: m.w, pages: H.pages }));
  // Max always reads the creator wallet too: with no main wallet, it is the starting point of the hunt
  if (deep && !M.masters.some((m) => m.w === fp.dev)) { addW(fp.dev, 'dev', 'Wallet créateur', 'a créé le token analysé', fp.creationSig); queue.push({ w: fp.dev, pages: 10 }); }
  // 2. older wallets: who financed the main wallet
  if (H.up && M.master) {
    const s0 = step(`${tag} : anciens wallets du dev (qui a financé le wallet principal)`);
    try {
      const r = await call('upchain', { address: M.master.w });
      const olds = r.chain.filter((x) => !x.label).slice(0, H.up);
      for (const x of olds) if (addW(x.funder, 'up', 'Ancien wallet', `a financé ${short(x.wallet)} : ${fmt(x.amount)} SOL le ${fDate(x.time)}`, x.sig)) queue.push({ w: x.funder, pages: H.upPages });
      const end = r.chain[r.chain.length - 1];
      M.upEnd = end && end.label ? `la piste remonte jusqu'à ${end.label}` : r.stop === 'none' ? 'aucun financement plus ancien' : r.stop === 'limit' ? 'la chaîne continue au-delà' : '';
      s0.done(`${pl(olds.length, 'wallet')} en amont${M.upEnd ? ` · ${M.upEnd}` : ''}`);
    } catch (e) { if (e instanceof Cancelled) throw e; s0.fail(e); }
    render();
  }
  const seenMint = new Set([mint]), paid = new Map(), paidDone = new Set(), readDone = new Set(), devDone = new Set(), lbDone = new Set(), fundDone = new Set();
  const LB = new Map();   // wallet → launches of the dev it bought in the first 10 seconds
  const cnt = (k) => M.rows.filter((x) => x.verdict === k).length;
  const rowOf = (m) => M.rows.find((x) => x.mint === m);
  const confirm = (t, dev, why, proof) => {
    const ex = rowOf(t.mint);
    if (ex) { if (ex.verdict !== 'confirmed') { ex.verdict = 'confirmed'; ex.why = why; ex.proof = proof; ex.dev = ex.dev || dev; return true; } return false; }
    seenMint.add(t.mint); M.rows.push({ mint: t.mint, name: t.name, symbol: t.symbol, liquidity: t.liquidity, dev, created: t.time || t.first || null, verdict: 'confirmed', why, proof, round: M.rounds }); return true;
  };

  // 3. everything a list of wallets bought or created, and everyone they paid
  const readHist = async (batch, round) => {
    const s2 = step(`${tag}${round > 1 ? ` · tour ${round}` : ''} : historique ${deep ? 'complet ' : ''}de ${pl(batch.length, 'wallet')} du dev (tokens achetés ou créés${H.paid ? ', wallets financés' : ''})`);
    let cand = [], made = 0; const before = paid.size;
    for (const rd of batch) {
      let cursor = null, done = false;
      try {
        for (let p = 0; p < rd.pages && !done; p += 10) {
          const r = await call('wmints', { address: rd.w, pages: Math.min(10, rd.pages - p), ...(cursor ? { cursor } : {}) });
          M.scanned += r.scanned; if (r.oldest) M.from = M.from ? Math.min(M.from, r.oldest) : r.oldest;
          for (const t of r.tokens) {
            if (t.mint === mint) continue;
            if (t.created) { if (confirm(t, rd.w, `créé par ${short(rd.w)}, wallet du dev déjà identifié`, t.created)) made++; continue; }
            if (t.buys > 0 && !seenMint.has(t.mint)) { seenMint.add(t.mint); cand.push({ ...t, by: rd.w }); }
          }
          const kn = known();
          for (const o of r.outs || []) { if (kn.has(o.w) || o.sol < 0.5) continue; const x = paid.get(o.w); if (x) x.sol += o.sol; else paid.set(o.w, { ...o, by: rd.w }); }
          s2.update(`${fmt(M.scanned)} transactions lues · ${pl(cand.length, 'token')} · ${pl(paid.size, 'wallet')} financés · ${fmt(M.credits)} crédits`);
          cursor = r.cursor; done = r.done || !cursor;
        }
        if (M.master && rd.w === M.master.w) M.histDone = done;
      } catch (e) { if (e instanceof Cancelled) throw e; M.failed = (M.failed || 0) + 1; M.lastErr = e.message; step(`${tag} : historique de ${short(rd.w)}`).fail(e); }
      render();
    }
    const total = cand.length; M.total = (M.total || 0) + total;
    cand.sort((x, y) => y.first - x.first); cand = cand.slice(0, round > 1 ? Math.min(60, H.cand) : H.cand);
    s2.done(`${fmt(M.scanned)} transactions lues${M.from ? ` (depuis le ${fDate(M.from)})` : ''} · ${pl(total, 'token')} achetés, ${cand.length} à vérifier${made ? ` · ${pl(made, 'token')} créés par ces wallets` : ''}${H.paid ? ` · ${pl(paid.size - before, 'wallet')} financés` : ''}`);
    return cand;
  };
  // 4. verification of each candidate: creation, delay before the buy, funding of its dev
  const verify = async (cand, round, again = false) => {
    if (!cand.length) return;
    const s3 = step(`${tag}${round > 1 ? ` · tour ${round}` : ''} : ${again ? 'nouvel essai — ' : ''}vérification de ${pl(cand.length, 'token')} (création, délai d'achat, financement du dev)`);
    const names = new Map(cand.map((t) => [t.mint, t]));
    const groups = new Map(); for (const t of cand) { if (!groups.has(t.by)) groups.set(t.by, []); groups.get(t.by).push(t); }
    let k = 0; const c0 = cnt('confirmed'), p0 = cnt('probable');
    for (const [by, list] of groups) {
      const todo = [...list]; const retried = new Set();
      while (todo.length) {
        const part = todo.splice(0, 5);
        try {
          const r = await call('maxscan', { master: by, ...(src ? { source: src } : {}), items: part.map((t) => `${t.mint}:${t.first}`).join(',') });
          for (const row of r.rows) {
            const t = names.get(row.mint) || {};
            if (row.verdict === 'skipped' && !retried.has(row.mint)) { retried.add(row.mint); todo.push(t); continue; }
            if (row.why && !(M.master && by === M.master.w)) row.why = row.why.replace(/le wallet principal lui-même/, `${short(by)}, wallet du dev`).replace(/le wallet principal/g, `${short(by)} (wallet du dev)`);
            if (!rowOf(row.mint)) M.rows.push({ ...row, name: row.name || t.name, symbol: row.symbol || t.symbol, liquidity: t.liquidity, by, round });
            k++;
          }
        } catch (e) { if (e instanceof Cancelled) throw e; for (const t of part) { M.rows.push({ mint: t.mint, name: t.name, verdict: 'error', why: e.message }); k++; } }
        s3.update(`${Math.min(k, cand.length)}/${cand.length} · ${fmt(M.credits)} crédits`); render();
      }
    }
    const bad = M.rows.filter((x) => x.verdict === 'error' && names.has(x.mint));
    if (bad.length && !again) { M.rows = M.rows.filter((x) => !bad.includes(x)); s3.update(`nouvel essai pour ${pl(bad.length, 'token')} en erreur…`); await new Promise((ok) => setTimeout(ok, 8000)); alive(run); await verify(bad.map((x) => names.get(x.mint)), round, true); }
    const err = M.rows.filter((x) => x.verdict === 'error' && names.has(x.mint)).length;
    (err ? s3.warn : s3.done)(`${pl(cnt('confirmed') - c0, 'confirmé')}, ${pl(cnt('probable') - p0, 'probable')}${err ? ` · ${pl(err, 'token')} non vérifié${err > 1 ? 's' : ''} (Helius a refusé)` : ''} · ${fmt(M.credits)} crédits`);
  };
  // 5. recreated wallets: every wallet the dev's wallets paid; one that created nothing may be the first
  //    throwaway of a new chain, so the money is followed down to the wallet that creates a token
  const recreated = async (round) => {
    const list = [...paid.values()].filter((x) => !paidDone.has(x.w) && !known().has(x.w)).sort((x, y) => y.sol - x.sol).slice(0, round > 1 ? 24 : H.paid);
    if (!list.length) return;
    const s5 = step(`${tag}${round > 1 ? ` · tour ${round}` : ''} : wallets recréés — ${pl(list.length, 'wallet')} financés par les wallets du dev`);
    let devs = 0, toks = 0; const hidden = [];
    for (let i = 0; i < list.length; i += 6) {
      const part = list.slice(i, i + 6); part.forEach((x) => paidDone.add(x.w));
      const r = await soft(() => call('createdby', { addresses: part.map((x) => x.w).join(',') }));
      for (const row of (r && r.rows) || []) {
        const p = paid.get(row.w); if (!p) continue;
        if (!(row.created || []).length) { if (!row.busy && !row.error && row.count > 0) hidden.push(p); continue; }
        devs++; devDone.add(row.w);
        addW(row.w, 'fresh', 'Wallet recréé', `financé par ${short(p.by)} : ${fmt(p.sol)} SOL le ${fDate(p.first)} · a créé ${pl(row.created.length, 'token')}`, p.sig);
        for (const c2 of row.created) if (c2.mint !== mint && confirm(c2, row.w, `créé par un wallet financé directement par ${short(p.by)} (${fmt(p.sol)} SOL)`, p.sig)) toks++;
      }
      s5.update(`${Math.min(i + 6, list.length)}/${list.length} · ${pl(devs, 'wallet')} dev · ${fmt(M.credits)} crédits`); render();
    }
    const follow = hidden.slice(0, round > 1 ? 12 : 30);
    for (let i = 0; i < follow.length; i += 3) {
      const part = follow.slice(i, i + 3);
      const r = await soft(() => call('downchain', { addresses: part.map((x) => x.w).join(',') }));
      for (const row of (r && r.rows) || []) {
        const p = paid.get(row.w), e = row.end; if (!p || !e || e.mint === mint) continue;
        devs++; devDone.add(e.wallet);
        addW(e.wallet, 'fresh', 'Wallet recréé', `au bout d'une chaîne de ${pl(e.depth - 1, 'wallet')} jetables partie de ${short(p.by)} (${fmt(p.sol)} SOL le ${fDate(p.first)})`, p.sig);
        if (confirm(e, e.wallet, `créé au bout d'une chaîne de ${pl(e.depth - 1, 'wallet')} jetables financée par ${short(p.by)}`, e.sig)) toks++;
      }
      s5.update(`chaînes cachées ${Math.min(i + 3, follow.length)}/${follow.length} · ${pl(devs, 'wallet')} dev · ${fmt(M.credits)} crédits`); render();
    }
    s5.done(`${pl(devs, 'wallet')} dev retrouvé${devs > 1 ? 's' : ''} (${follow.length} chaînes de wallets jetables suivies) · ${pl(toks, 'token')} de plus`);
  };
  // 6. the dev wallets found: what else did they create?
  const devTokens = async () => {
    const devs = new Map();
    for (const x of M.rows) if ((x.verdict === 'confirmed' || x.verdict === 'probable') && x.dev && !devDone.has(x.dev) && !readDone.has(x.dev)) { const d = devs.get(x.dev) || { dev: x.dev, best: x.verdict, of: x.name }; if (x.verdict === 'confirmed') d.best = 'confirmed'; devs.set(x.dev, d); }
    const list = [...devs.values()].sort((p, q) => (p.best === 'confirmed' ? 0 : 1) - (q.best === 'confirmed' ? 0 : 1)).slice(0, H.devs);
    if (!list.length) return;
    const s4 = step(`${tag} : autres tokens créés par les ${pl(list.length, 'wallet')} dev trouvés`);
    let added = 0, k = 0;
    for (const d of list) {
      devDone.add(d.dev);
      const r = await soft(() => call('wmints', { address: d.dev, pages: 3 }));
      for (const t of (r && r.tokens) || []) if (t.created && !rowOf(t.mint) && t.mint !== mint) { added++; seenMint.add(t.mint); M.rows.push({ mint: t.mint, name: t.name, symbol: t.symbol, liquidity: t.liquidity, dev: d.dev, created: t.first, verdict: d.best, why: `créé par le même wallet dev que ${d.of || 'un token retenu'}`, proof: t.created, round: M.rounds }); }
      if (d.best === 'confirmed' && r) { addW(d.dev, 'dev', 'Wallet créateur', `a créé ${d.of || 'un token confirmé'}`, null); const kn = known(); for (const o of r.outs || []) if (!kn.has(o.w) && o.sol >= 0.5 && !paid.has(o.w)) paid.set(o.w, { ...o, by: d.dev }); }
      s4.update(`${++k}/${list.length} · ${fmt(M.credits)} crédits`); render();
    }
    s4.done(`${pl(added, 'token')} de plus`);
  };
  // 7. launch buyers: who bought the dev's tokens in their first 10 seconds, launch after launch?
  //    A wallet funded by a wallet of the dev is a secondary wallet; the others are only recurring buyers.
  const bundles = async () => {
    const toks = [mint, ...M.rows.filter((x) => x.verdict === 'confirmed').sort((a, b) => (b.created || 0) - (a.created || 0)).map((x) => x.mint)].filter((m) => !lbDone.has(m)).slice(0, 24);
    if (!toks.length) return [];
    const s7 = step(`${tag} : acheteurs des 10 premières secondes de ${pl(toks.length, 'token')} du dev (wallets secondaires)`);
    for (let i = 0; i < toks.length; i += 3) {
      const part = toks.slice(i, i + 3); part.forEach((m) => lbDone.add(m));
      const r = await soft(() => call('lbuyers', { mints: part.join(',') }));
      for (const row of (r && r.rows) || []) if (row.error || row.skipped) { M.failed = (M.failed || 0) + 1; M.lastErr = row.error || 'temps dépassé'; lbDone.delete(row.mint); }
      for (const row of (r && r.rows) || []) for (const b of row.buyers || []) { const a = LB.get(b.w) || []; if (!a.some((x) => x.mint === row.mint)) a.push({ mint: row.mint, delay: b.delay, sig: b.sig }); LB.set(b.w, a); }
      s7.update(`${Math.min(i + 3, toks.length)}/${toks.length} · ${fmt(M.credits)} crédits`);
    }
    const nTok = lbDone.size, kn = known(), creators = new Set(M.rows.map((x) => x.dev).filter(Boolean));
    const pick = [...LB.entries()].filter(([w, a]) => !kn.has(w) && !creators.has(w) && !fundDone.has(w) && (a.length >= 2 || a.some((x) => x.mint === mint && x.delay <= 2)))
      .sort((p, q) => q[1].length - p[1].length).slice(0, 32);
    const fresh = [];
    for (let i = 0; i < pick.length; i += 8) {
      const part = pick.slice(i, i + 8); part.forEach(([w]) => fundDone.add(w));
      const r = await soft(() => call('fundersof', { addresses: part.map(([w]) => w).join(',') }));
      for (const row of (r && r.rows) || []) {
        const a = LB.get(row.w) || []; const k2 = known();
        const first = a.slice().sort((x, y) => x.delay - y.delay)[0];
        if (row.from && k2.has(row.from) && !(row.from === src && fp.source.activity && fp.source.activity.perDay > 100)) {
          if (addW(row.w, 'side', 'Wallet secondaire', `premier financement reçu de ${short(row.from)}, wallet du dev (${fmt(row.amount)} SOL le ${fDate(row.time)}) · a acheté ${a.length} lancement${a.length > 1 ? 's' : ''} du dev dans les 10 premières secondes`, row.sig)) fresh.push({ w: row.w, pages: 20 });
        } else if (a.length >= 2) {
          const bot = row.count >= 1000 && !row.exact;
          M.buyers.push({ w: row.w, n: a.length, of: nTok, bot, from: row.from || null, label: row.label || null, sig: first && first.sig, delay: first ? first.delay : null, count: row.count, exact: row.exact });
        }
      }
      s7.update(`financement de ${Math.min(i + 8, pick.length)}/${pick.length} acheteurs · ${fmt(M.credits)} crédits`); render();
    }
    for (const b of M.buyers) b.of = nTok;
    const byFrom = new Map(); for (const b of M.buyers) if (b.from && !b.label) byFrom.set(b.from, (byFrom.get(b.from) || 0) + 1);
    for (const b of M.buyers) b.shared = b.from && byFrom.get(b.from) > 1 ? byFrom.get(b.from) : 0;
    const side = M.wallets.filter((x) => x.kind === 'side').length;
    s7.done(`${pl(LB.size, 'acheteur')} lus sur ${pl(nTok, 'lancement')} · ${pl(side, 'wallet')} secondaire${side > 1 ? 's' : ''} financé${side > 1 ? 's' : ''} par le dev · ${pl(M.buyers.length, 'acheteur')} récurrent${M.buyers.length > 1 ? 's' : ''}`);
    return fresh.slice(0, 6);
  };
  // 8. where the money goes after each launch: a wallet that collects from several dev wallets, or an exchange
  const cashouts = () => {
    const by = new Map();
    const feed = (list, tok) => { for (const c of list || []) { const x = by.get(c.to) || { to: c.to, sol: 0, toks: new Set(), sig: c.sig, label: c.label || null, kind: c.kind || null, activity: c.activity || null }; x.sol += c.amount || 0; x.toks.add(tok); by.set(c.to, x); } };
    feed(fp.cashout, mint);
    for (const r of M.rows) if (r.verdict === 'confirmed') feed(r.cashout, r.mint);
    M.exits = [...by.values()].filter((x) => x.kind === 'exchange').map((x) => ({ to: x.to, label: x.label, sol: Math.round(x.sol * 100) / 100, n: x.toks.size, sig: x.sig })).sort((a, b) => b.sol - a.sol);
    const fresh = [];
    for (const x of by.values()) {
      if (x.label || x.toks.size < 2) continue;
      const busy = x.activity && x.activity.perDay != null && x.activity.perDay > 100;
      if (addW(x.to, 'cash', 'Wallet de collecte', `a reçu ${fmt(Math.round(x.sol * 100) / 100)} SOL après ${x.toks.size} lancements du dev${busy ? ' — adresse très active, peut-être un service' : ''}`, x.sig) && !busy) fresh.push({ w: x.to, pages: 20 });
    }
    return fresh.slice(0, 4);
  };

  // A wallet that buys dozens of launches from many different devs behaves like a sniper: for it, « bought at
  // launch » alone is a weak link. Such rows stay « probable » only with a second trace (same camouflage chain).
  const grade = () => {
    const per = new Map();
    for (const x of M.rows) if (x.by && (x.verdict === 'probable' || x.verdict === 'weak')) { const g = per.get(x.by) || { n: 0, devs: new Set() }; g.n++; if (x.dev) g.devs.add(x.dev); per.set(x.by, g); }
    M.snipers = [...per.entries()].filter(([, g]) => g.n >= 20 && g.devs.size >= 15).map(([w]) => w);
    for (const x of M.rows) {
      if (x.verdict !== 'probable' && x.verdict !== 'weak') continue;
      const same = fp.pattern && x.pattern && x.pattern === fp.pattern && (x.hops || 0) >= 3;
      if (same && !x.same) { x.same = true; x.why = `${x.why || ''} ; même chaîne de camouflage (${x.hops} wallets jetables, même schéma de montants)`; }
      x.verdict = M.snipers.includes(x.by) && !x.same ? 'weak' : 'probable';
    }
  };
  const ROUNDS = deep ? 3 : 1;
  for (let round = 1; round <= ROUNDS && queue.length; round++) {
    M.rounds = round;
    const batch = queue.splice(0).filter((r) => !readDone.has(r.w)); batch.forEach((r) => readDone.add(r.w));
    if (!batch.length) break;
    await verify(await readHist(batch, round), round);
    if (deep) grade();
    if (H.devs) await devTokens();
    if (!deep) break;
    await recreated(round);
    await devTokens();
    for (const r of await bundles()) queue.push(r);
    for (const r of cashouts()) queue.push(r);
    grade(); render();
  }
  if (deep) cashouts();
  M.left = queue.length;
  if (!M.master && !M.rows.some((x) => x.verdict === 'confirmed' || x.verdict === 'probable') && M.wallets.length <= 1) M.empty = true;
  M.state = 'done'; M.took = Math.round((Date.now() - M.t0) / 1000);
}
const W_KIND = { main: ['crown', 'main'], up: ['history', 'up'], fresh: ['spark', 'fresh'], dev: ['hammer', 'dev'], side: ['users', 'side'], cash: ['inbox', 'cash'] };
function maxJson() {
  const M = S.max; if (!M) return;
  const out = { token: M.mint, date: new Date().toISOString(), profondeur: M.deep ? 'Max' : S.depth.name, credits: M.credits, duree_s: M.took || null, transactions_lues: M.scanned,
    wallets_du_dev: M.wallets.map((x) => ({ wallet: x.w, role: x.role, pourquoi: x.why, preuve: x.sig || null })),
    tokens: M.rows.filter((x) => x.verdict === 'confirmed' || x.verdict === 'probable').map((x) => ({ mint: x.mint, nom: x.name || null, verdict: x.verdict === 'confirmed' ? 'confirmé' : 'probable', pourquoi: x.why || null, preuve: x.proof || null, dev: x.dev || null, cree_le: x.created ? new Date(x.created * 1000).toISOString() : null })),
    acheteurs_recurrents: M.buyers.map((b) => ({ wallet: b.w, lancements: b.n, sur: b.of, bot_probable: b.bot, premier_financeur: b.from, exchange: b.label })),
    sorties_exchange: M.exits, note: 'Indices lus sur la blockchain, chacun avec sa transaction ; pas une preuve d\'identité.' };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' })); a.download = `memeforensic-max-${M.mint.slice(0, 8)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function maxBox() {
  const M = S.max;
  if (!M) return '';
  const head = `<h3>${ico(M.deep ? 'bolt' : 'coin')}Autres tokens du dev${M.deep ? ' <span class="tagmax">Max</span>' : ''}</h3>`;
  const V = { confirmed: ['Confirmé', 'l4', 'check'], probable: ['Probable', 'l3', 'help'] };
  const rows = M.rows.filter((x) => V[x.verdict]).sort((a, b) => (a.verdict === b.verdict ? (b.created || 0) - (a.created || 0) : a.verdict === 'confirmed' ? -1 : 1));
  const weak = M.rows.filter((x) => x.verdict === 'weak').sort((a, b) => (b.created || 0) - (a.created || 0));
  const rest = M.rows.filter((x) => !V[x.verdict] && x.verdict !== 'weak');
  if (M.note && !M.master && !M.deep) return `<section class="box">${head}<p class="muted">${esc(M.note)}</p></section>`;
  if (!M.master && !M.deep) return `<section class="box">${head}<p class="muted">Recherche du wallet principal…</p></section>`;
  const devs = new Map(); for (const x of rows) if (x.dev) devs.set(x.dev, (devs.get(x.dev) || 0) + 1);
  const nC = rows.filter((x) => x.verdict === 'confirmed').length, nP = rows.length - nC;
  const dated = rows.filter((x) => x.verdict === 'confirmed' && x.created).map((x) => x.created);
  const span = dated.length > 1 ? `du ${fDate(Math.min(...dated))} au ${fDate(Math.max(...dated))}` : '';
  const took = M.took ? (M.took >= 120 ? `${Math.round(M.took / 60)} min` : `${M.took} s`) : null;
  const stat = (ic, n, l, cls = '') => `<div class="mx-s ${cls}">${ico(ic)}<b>${n}</b><span>${l}</span></div>`;
  const stats = `<div class="mx-stats">${stat('wallet', M.wallets.length, `wallet${M.wallets.length > 1 ? 's' : ''} du dev`)}${stat('check', nC, `token${nC > 1 ? 's' : ''} confirmé${nC > 1 ? 's' : ''}`, 'hot')}${stat('help', nP, `probable${nP > 1 ? 's' : ''}`)}${M.deep ? stat('users', M.buyers.length, `acheteur${M.buyers.length > 1 ? 's' : ''} récurrent${M.buyers.length > 1 ? 's' : ''}`) : ''}${stat('list', fmt(M.scanned), 'transactions lues')}${stat('gauge', fmt(M.credits), 'crédits')}${took ? stat('clock', took, M.rounds > 1 ? `${M.rounds} tours` : 'durée') : stat('clock', '…', 'en cours')}</div>`;
  const wl = M.wallets.length > 1 || (M.deep && M.wallets.length) ? `<h4>${ico('wallet')}Wallets du dev retrouvés <span class="muted">${M.wallets.length}</span></h4><div class="tbl-wrap in"><table class="tbl"><thead><tr><th>Wallet</th><th>Rôle</th><th>Pourquoi</th><th>Preuve</th></tr></thead><tbody>${M.wallets.map((x) => { const k = W_KIND[x.kind] || ['wallet', '']; return `<tr><td>${addr(x.w)}</td><td><span class="who ${k[1]}">${ico(k[0])}${esc(x.role)}</span></td><td class="why">${esc(x.why)}</td><td>${x.sig ? sigLink(x.sig, 4) : '—'}</td></tr>`; }).join('')}</tbody></table></div>` : '';
  const tk = rows.length ? `<h4>${ico('coin')}Tokens du dev <span class="muted">${rows.length}</span>${span ? ` <span class="muted small">confirmés ${span}</span>` : ''}</h4><div class="tbl-wrap in"><table class="tbl"><thead><tr><th>Token</th><th>Verdict</th><th>Pourquoi</th><th>Créé le</th><th>Dev</th><th></th></tr></thead><tbody>${rows.map((x) => `<tr><td><b>${esc(nm(x.name || 'Nom inconnu'))}</b> <span class="muted">${esc(nm(x.symbol || '', 10))}</span><div>${addr(x.mint, { inv: false })}</div></td>
    <td><span class="vd ${V[x.verdict][1]}">${ico(V[x.verdict][2])}${V[x.verdict][0]}</span></td><td class="why">${esc(x.why || '')} ${x.proof ? sigLink(x.proof, 4) : ''}</td><td>${fDT(x.created)}</td>
    <td>${addr(x.dev)}${devs.get(x.dev) > 1 ? `<div class="muted small">${devs.get(x.dev)} tokens de cette liste</div>` : ''}</td><td><button class="btn ghost sm" data-inv="${x.mint}">Investiguer</button></td></tr>`).join('')}</tbody></table></div>` : `<p class="muted small">${M.state === 'run' ? 'Recherche en cours…' : 'Aucun autre token du dev trouvé dans les transactions lues.'}</p>`;
  const by = M.buyers.slice().sort((a, b) => (a.bot ? 1 : 0) - (b.bot ? 1 : 0) || b.n - a.n).slice(0, 30);
  const bl = by.length ? `<h4>${ico('users')}Acheteurs récurrents au lancement <span class="muted">${M.buyers.length}</span></h4><div class="tbl-wrap in"><table class="tbl"><thead><tr><th>Wallet</th><th>Lancements achetés</th><th>Ce que c'est</th><th>Premier financement</th><th>Exemple</th></tr></thead><tbody>${by.map((b) => `<tr><td>${addr(b.w)}</td><td><b>${b.n}</b> sur ${b.of} <span class="muted small">dans les 10 s</span></td><td>${b.bot ? `<span class="who bot">${ico('bot')}Bot probable</span><div class="muted small">plus de 1 000 transactions</div>` : `<span class="who rec">${ico('eye')}Acheteur récurrent</span>${b.shared ? `<div class="muted small">même financeur que ${b.shared - 1} autre${b.shared > 2 ? 's' : ''}</div>` : ''}`}</td><td>${b.label ? esc(b.label) : b.from ? addr(b.from) : '—'}</td><td>${b.sig ? sigLink(b.sig, 4) : '—'}</td></tr>`).join('')}</tbody></table></div><p class="muted small">Ces wallets achètent les tokens du dev dans les 10 secondes suivant leur création, lancement après lancement, sans financement direct par un wallet du dev : wallets cachés du dev, ou snipers qui le suivent. Indice, pas preuve.</p>` : '';
  const ex = M.exits.length ? `<h4>${ico('exit')}Sorties vers les exchanges</h4><ul class="fp">${M.exits.map((x) => `<li>${svcBadge({ name: x.label, kind: 'exchange' })} <b>${fmt(x.sol)} SOL</b> envoyés par le${x.n > 1 ? `s devs de ${x.n} tokens` : ' dev'} après le lancement ${x.sig ? sigLink(x.sig, 4) : ''}</li>`).join('')}</ul>` : '';
  return `<section class="box dev-fp mx">${head}${stats}
  <ul class="fp">${M.master ? `<li>${ico('crown')}Wallet principal du dev : ${addr(M.master.w)} — a envoyé <b>${fmt(M.master.sent)} SOL</b> à la source ${M.master.sig ? sigLink(M.master.sig, 4) : ''} et acheté ce token <b>${M.master.delay <= 0 ? 'dans la seconde' : `${M.master.delay} s`}</b> après sa création ${M.master.buySig ? sigLink(M.master.buySig, 4) : ''}.</li>` : `<li>${ico('alert')}${esc(M.note || 'Wallet principal non identifié.')} La recherche part du wallet créateur.</li>`}
  <li>${ico('list')}${fmt(M.scanned)} transactions lues${M.from ? `, depuis le ${fDate(M.from)}` : ''}${M.histDone ? ' (tout l\'historique du wallet principal)' : M.state === 'done' && M.master ? ' : l\'historique du wallet principal est plus long' : ''}${M.upEnd ? ` · ${esc(M.upEnd)}` : ''}${M.state === 'run' ? (M.pause ? ` · Helius demande d'attendre : pause de ${M.pause} s…` : ' · recherche en cours…') : ''}</li>${M.failed ? `<li>${ico('alert')}<b>${M.failed} lecture${M.failed > 1 ? 's' : ''} refusée${M.failed > 1 ? 's' : ''}</b> après 5 essais (${esc(M.lastErr || '')}) : le résultat est incomplet sur ces points, relancez plus tard.</li>` : ''}</ul>
  ${wl}${tk}${bl}${ex}
  ${weak.length ? `<details class="mx-weak"><summary>${ico('eye')}${weak.length} tokens achetés au lancement, lien faible</summary><p class="muted small">${(M.snipers || []).map((w) => short(w)).join(', ')} achète des dizaines de lancements de devs différents dans la minute suivant leur création : il se comporte comme un sniper. Pour ces tokens, l'achat au lancement est la seule trace, sans financement commun ni même chaîne de camouflage.</p><div class="tbl-wrap in"><table class="tbl"><thead><tr><th>Token</th><th>Acheté après</th><th>Créé le</th><th>Dev</th></tr></thead><tbody>${weak.slice(0, 150).map((x) => `<tr><td><b>${esc(nm(x.name || 'Nom inconnu'))}</b><div>${addr(x.mint, { inv: false })}</div></td><td>${x.delay != null ? (x.delay <= 0 ? 'même seconde' : `${x.delay} s`) : '—'}</td><td>${fDT(x.created)}</td><td>${addr(x.dev)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
  ${rest.length ? `<p class="muted small">${rest.filter((x) => x.verdict === 'late').length} tokens achetés plus d'une minute après leur création (trading ordinaire, non retenus), ${rest.filter((x) => x.verdict === 'nocreation').length} sans création lisible, ${rest.filter((x) => x.verdict === 'error').length} en erreur.</p>` : ''}
  ${M.deep && M.state === 'done' && M.left ? `<p class="muted small">${M.left} wallet${M.left > 1 ? 's' : ''} du dev trouvé${M.left > 1 ? 's' : ''} au dernier tour n'${M.left > 1 ? 'ont' : 'a'} pas été fouillé${M.left > 1 ? 's' : ''} : cliquez sur Investiguer à côté de son adresse pour continuer.</p>` : ''}
  ${!M.deep && M.state === 'done' && (M.total > M.rows.length || !M.histDone) ? `<p class="muted small">${ico('bolt')}Recherche limitée à ${fmt(M.scanned)} transactions du wallet principal et ${M.rows.length} tokens${M.total > M.rows.length ? ` sur ${M.total}` : ''}. La profondeur <b>Max</b> lit tout son historique, remonte ses anciens wallets, suit les chaînes de wallets jetables, retrouve ses wallets secondaires et ses sorties vers les exchanges ; elle dure 15 à 45 minutes.</p>` : ''}
  <p class="muted small"><b>Confirmé</b> : le dev du token a été financé par la même source ou par un wallet du dev, transaction à l'appui. <b>Probable</b> : un wallet du dev l'a acheté dans la minute suivant la création, mais le dev a été financé ailleurs — il peut s'agir du même dev par une autre route, ou d'un autre dev qu'il suit. Ce sont des indices, pas une preuve d'identité.</p>
  ${M.state === 'done' && (rows.length || M.wallets.length > 1) ? `<p><button class="btn ghost sm" data-maxjson="1">${ico('download')}Télécharger le rapport (JSON)</button></p>` : ''}</section>`;
}
async function runCompare(a, b, run) {
  S.mode = 'compare'; S.cmpQ = [a, b];
  const st = step('Empreinte des deux devs et comparaison');
  try { S.cmp = await api('compare', { a, b }); alive(run); st.done(S.cmp.error ? S.cmp.error : `Même dev : ${S.cmp.level.toLowerCase()} (${S.cmp.score} %)`); }
  catch (e) { if (e instanceof Cancelled) throw e; S.cmp = { error: e.message }; st.fail(e); }
}

async function runToken(mint, run) {
  S.mode = 'token'; S.target = mint; role(mint, 'Token analysé');
  const st = step('Fiche du token : nom, autorités, supply, principaux holders');
  try {
    S.token = await api('token', { mint }); alive(run);
    S.meta[mint] = { name: S.token.name, symbol: S.token.symbol };
    for (const h of S.token.holders) if (h.owner && h.ownerKind === 'wallet') role(h.owner, 'Top holder');
    st.done(`${S.token.name || 'Nom inconnu'}${S.token.symbol ? ` (${S.token.symbol})` : ''} · supply ${fmt(S.token.supply)}`);
  } catch (e) { if (e instanceof Cancelled) throw e; S.tokenErr = e.message; st.fail(e); return; }

  const so = step('Recherche de la transaction de création du token');
  let creator = null;
  try {
    // Helius: the first transactions in chronological order (10 credits, any token age). Otherwise: walk back page by page.
    let o = null;
    if (window.__mfStatus && window.__mfStatus.helius) {
      try {
        const f = await api('first', { address: mint, limit: 40 }); alive(run);
        if (f.method === 'helius-asc' && f.items.length) { o = { reached: true, providerEdge: false, scanned: f.items.length, first: f.items, viaAsc: true }; so.update('Premières transactions lues dans l\'ordre chronologique'); }
      } catch (e) { if (e instanceof Cancelled) throw e; }
    }
    if (!o) o = await findOrigin(mint, S.depth.originPages, run, so, 40);
    addTxs(mint, o.first);
    const ctFound = o.first.find((t) => t.createdMints.some((c) => c.mint === mint));
    if (o.reached || ctFound) {
      const ct = ctFound || o.first[0];
      const cm = ct && ct.createdMints.find((c) => c.mint === mint);
      creator = ct ? ct.feePayer : null;
      S.creation = { status: cm ? 'found' : 'first', sig: ct && ct.signature, time: ct && ct.time, feePayer: ct && ct.feePayer, signers: ct ? ct.signers : [], launchpad: ct && ct.launchpad,
        initialMintAuthority: cm ? cm.mintAuthority : null, initialFreezeAuthority: cm ? cm.freezeAuthority : null, scanned: o.scanned, programs: ct ? ct.programs : [] };
      if (creator) role(creator, 'Créateur (signataire de la création)');
      // early buyers: owners whose balance of this token went up in the first transactions
      const seen = new Set();
      for (const t of o.first) {
        if (!t.ok) continue;
        for (const [owner, ch] of Object.entries(t.tokenChanges || {})) {
          const d = ch[mint];
          if (!d || d <= 0 || seen.has(owner)) continue;
          seen.add(owner);
          S.early.push({ owner, amount: d, sig: t.signature, time: t.time, sameTxAsCreation: ct && t.signature === ct.signature, type: t.type });
        }
      }
      S.early = S.early.slice(0, 25);
      try { await classifyAddrs(S.early.map((e) => e.owner), run); } catch (e) { if (e instanceof Cancelled) throw e; }
      for (const e of S.early) if (!isProgramish(e.owner)) role(e.owner, 'Premier acheteur');
      so.done(cm ? `Créé le ${fDT(ct.time)} · signataire ${short(creator)}${ct.launchpad ? ` · via ${ct.launchpad}` : ''}` : `Première transaction trouvée (${fDT(ct.time)}), sans instruction de création lisible`);
    } else {
      S.creation = { status: 'notReached', scanned: o.scanned, limitedFrom: o.limitedFrom };
      if (S.token.jupDev) { creator = S.token.jupDev; role(creator, 'Développeur selon Jupiter (non vérifié)'); }
      so.warn(`${o.providerEdge ? `Création non visible : le fournisseur ne garde l'historique que depuis le ${fDT(o.limitedFrom.time)} et ce token est plus ancien. Une clé Helius donne l'historique complet.` : `Création non atteinte après ${fmt(o.scanned)} transactions.`}${S.token.jupDev ? ` Jupiter indique ${short(S.token.jupDev)} comme développeur : utilisé comme piste, non vérifié on-chain.` : ''}${o.providerEdge ? '' : ' Passez en profondeur « Approfondie » pour remonter plus loin.'}`);
    }
  } catch (e) { if (e instanceof Cancelled) throw e; S.creation = { status: 'error', error: e.message }; so.fail(e); }

  const sh = step('Transactions récentes du token');
  try { const r = await fetchHistory(mint, 50, run, sh); sh.done(`${r.got} transactions récentes`); } catch (e) { if (e instanceof Cancelled) throw e; sh.fail(e); }

  if (creator) {
    const who = S.creation && S.creation.feePayer === creator ? 'Créateur' : 'Développeur selon Jupiter';
    await analyzeWallet(creator, { tx: S.depth.creatorTx, origin: S.depth.walletOrigin, run, label: `${who} ${short(creator)}` });
    const ma = S.token.mintAuthority;
    if (ma && ma !== creator && S.det && W(ma)) role(ma, 'Mint authority actuelle');
    if (S.creation && S.creation.status === 'found') { await runDevLinks(mint, run); await runMax(mint, run); }
  }
  await cascade(creator, run);
  await holdersFunding(run);
  await earlyFunding(run);
  await finalizeTokens(run);
  await groupAges(run);
}

async function runWallet(addr, run, kind) {
  S.mode = kind === 'exchange' ? 'exchange' : 'wallet'; S.target = addr;
  role(addr, kind === 'exchange' ? 'Exchange analysé' : 'Adresse analysée');
  if (kind === 'exchange') {
    step('Adresse d\'exchange connue').done(`${S.det.label.name} · ${S.det.label.role}. Les fonds entrant ici ne peuvent plus être suivis on-chain.`);
    await analyzeWallet(addr, { tx: 50, origin: 0, run, label: S.det.label.name });
    return;
  }
  await analyzeWallet(addr, { tx: S.depth.walletTx, origin: S.depth.walletOrigin, run, label: `Wallet ${short(addr)}` });
  await cascade(addr, run);
  await finalizeTokens(run);
  await groupAges(run);
}

async function runProgram(addr, run) {
  S.mode = 'program'; S.target = addr; role(addr, 'Programme / compte de programme');
  step('Type d\'adresse').warn(S.det.message || 'Compte de programme');
  const sh = step('Transactions récentes');
  try { const r = await fetchHistory(addr, 50, run, sh); sh.done(`${r.got} transactions`); } catch (e) { if (e instanceof Cancelled) throw e; sh.fail(e); }
}

async function runSignature(sig, run) {
  S.mode = 'signature'; S.target = sig;
  const st = step('Lecture de la transaction');
  try {
    const p = await api('parse', { sigs: sig }); alive(run);
    if (!p.items.length) throw new Error((p.errors[0] && p.errors[0].error) || 'Transaction introuvable.');
    const t = p.items[0];
    S.tx = t; addTxs(sig, [t]);
    for (const s of t.signers) role(s, 'Signataire');
    for (const tr of t.transfers) { if (tr.from) role(tr.from, 'Participant'); if (tr.to) role(tr.to, 'Participant'); }
    for (const c of t.createdMints) S.related.set(c.mint, { mint: c.mint, creator: t.feePayer, sig: t.signature, time: t.time, launchpad: t.launchpad, mintAuthority: c.mintAuthority, freezeAuthority: c.freezeAuthority, feePayer: t.feePayer });
    st.done(`${t.ok ? 'Réussie' : 'Échouée'} · ${fDT(t.time)} · ${t.transfers.length} mouvement${t.transfers.length > 1 ? 's' : ''}`);
  } catch (e) { if (e instanceof Cancelled) throw e; st.fail(e); return; }
  await finalizeTokens(run);
}

// Wallets connected to the main one, analyzed more lightly.
async function cascade(main, run) {
  if (!main || !S.depth.cascade) return;
  const helius = window.__mfStatus && window.__mfStatus.helius;
  const opts = (label) => ({ tx: S.depth.cascadeTx, origin: S.depth === DEPTH.deep || helius ? 3 : 0, run, label });
  const usable = (a) => a && a !== main && a !== S.target && !labelKind(a) && !isProgramish(a);
  // 1. the funding chain above the main wallet, followed until it ends: exchange, service funding many wallets,
  //    no older funding, or the depth limit. The reason is kept and shown.
  let cur = main; const inChain = new Set([main]);
  S.chainStop = null;
  for (let lvl = 1; ; lvl++) {
    const o = S.W.get(cur) && S.W.get(cur).origin;
    const f = o && o.funder;
    if (!f) { S.chainStop = { why: o ? 'none' : 'unknown', at: cur, lvl: lvl - 1 }; break; }
    if (f.partial) { S.chainStop = { why: 'partial', at: cur, lvl: lvl - 1 }; break; }
    try { await classifyAddrs([f.funder], run); } catch (e) { if (e instanceof Cancelled) throw e; }
    const l = labelFor(f.funder);
    if (l) { role(f.funder, 'Financeur initial'); S.chainStop = { why: l.kind === 'exchange' ? 'exchange' : 'label', at: f.funder, name: l.name, sig: f.sig, lvl }; break; }
    if (isProgramish(f.funder)) { S.chainStop = { why: 'program', at: f.funder, sig: f.sig, lvl }; break; }
    if (inChain.has(f.funder)) { S.chainStop = { why: 'loop', at: f.funder, lvl: lvl - 1 }; break; }
    if (lvl > (S.depth.chain || 1)) { S.chainStop = { why: 'limit', at: f.funder, lvl: lvl - 1 }; break; }
    inChain.add(f.funder);
    role(f.funder, lvl === 1 ? 'Financeur initial' : 'Chaîne de financement');
    if (!W(f.funder).analyzed) { alive(run); await analyzeWallet(f.funder, opts(`Financeur niveau ${lvl} ${short(f.funder)}`)); }
    const fanout = counterparties(f.funder).filter((c) => c.out / (new Set(c.sigs).size || 1) >= 0.2).length;
    if (fanout > 50) { S.chainStop = { why: 'hub', at: f.funder, n: fanout, lvl }; break; }
    cur = f.funder;
  }
  render();
  if (hasHelius()) { await traceFresh(main, run, opts, usable); return; }
  // 2. around the main wallet: wallets it really funded, and wallets it exchanged tokens with directly (no DEX)
  const chainAddrs = []; { let c2 = main; for (let i = 0; i < 8; i++) { const f = S.W.get(c2) && S.W.get(c2).origin && S.W.get(c2).origin.funder; if (!f || !S.W.get(f.funder) || !S.W.get(f.funder).analyzed) break; chainAddrs.push(f.funder); c2 = f.funder; } }
  const realOut = (a) => counterparties(a).filter((c) => c.out / (new Set(c.sigs).size || 1) >= 0.2).sort((x, y) => y.out - x.out).map((c) => c.addr);
  const tokPartners = (a) => edges().filter((e) => (e.from === a || e.to === a) && Object.keys(e.tokens).length).map((e) => (e.from === a ? e.to : e.from));
  const choose = async (list, n) => {
    const u = [...new Set(list)].filter(usable).slice(0, 120);
    try { await classifyAddrs(u, run); } catch (e) { if (e instanceof Cancelled) throw e; }
    return u.filter((a) => S.kinds[a] && S.kinds[a].kind === 'wallet' && !W(a).analyzed).slice(0, n);
  };
  const explore = async (list, n, title, label, roleName) => {
    const pick = await choose(list, n);
    if (!pick.length) return [];
    step(title).done(`${pick.length} wallet${pick.length > 1 ? 's' : ''}`);
    await pool(pick, 3, async (a) => { alive(run); if (roleName) role(a, roleName); await analyzeWallet(a, opts(`${label} ${short(a)}`)); });
    return pick;
  };
  const w1 = await explore([...realOut(main), ...tokPartners(main)], S.depth.cascade, 'Wallets financés par l\'adresse ou liés par un transfert direct de tokens', 'Lié', null);
  // 3. "sister" wallets: other wallets funded by the same sources as the main wallet
  if (S.depth.siblings) await explore(chainAddrs.flatMap((f) => realOut(f)), S.depth.siblings, 'Wallets financés par les mêmes sources que l\'adresse', 'Même source', 'Même source de fonds');
  // 4. one ring further (Approfondie): wallets funded by the wallets found above
  if (S.depth.ring2) await explore(w1.flatMap((x) => [...realOut(x), ...tokPartners(x)]), S.depth.ring2, 'Deuxième cercle : wallets financés par les wallets liés', 'Cercle 2', null);
}

// Follows, wave after wave, every wallet younger than 7 days tied to the creator by a real transfer:
// first funding, SOL sent or received (0.2 SOL or more per transaction), direct token transfer.
// Older wallets are recorded with their age but neither counted nor followed.
async function traceFresh(main, run, opts, usable) {
  const st = step('Traque des wallets de moins de 7 jours liés au créateur');
  const T = { fetched: 0, started: 0, skipped: 0, levels: 0, capped: false };
  const real = (c) => (c.in + c.out) / (new Set(c.sigs).size || 1) >= 0.2;
  const neigh = (a) => {
    const f = S.W.get(a) && S.W.get(a).origin && S.W.get(a).origin.funder;
    return [...(f && !f.partial ? [f.funder] : []), ...counterparties(a).filter((c) => (real(c) || c.tokens) && !feeLike().has(c.addr)).map((c) => c.addr)];
  };
  const seen = new Set([main]);
  let wave = [main];
  for (let lvl = 1; wave.length && lvl <= (S.depth.levels || 3); lvl++) {
    let cand = [...new Set(wave.flatMap(neigh))].filter((a) => usable(a) && !seen.has(a));
    try { await classifyAddrs(cand.slice(0, 300), run); } catch (e) { if (e instanceof Cancelled) throw e; }
    cand = cand.filter((a) => (S.kinds[a] && S.kinds[a].kind === 'wallet') || (S.W.get(a) && S.W.get(a).analyzed));
    if (!cand.length) break;
    T.levels = lvl;
    // wallets whose age is already known cost nothing; new lookups are limited by the depth
    const known = cand.filter((a) => birthOf(a)), fresh0 = cand.filter((a) => !birthOf(a));
    const room = Math.max(0, S.depth.ageChecks - T.fetched);
    if (fresh0.length > room) { T.skipped += fresh0.length - room; T.capped = true; }
    const look = fresh0.slice(0, room);
    cand = [...known, ...look];
    cand.forEach((a) => seen.add(a));
    st.update(`niveau ${lvl} : âge de ${look.length} wallet${look.length > 1 ? 's' : ''}`);
    await fetchAges(look, run);
    T.fetched += look.length;
    // very active wallets (1 000 transactions in a few days): the exact first transaction costs 11 credits, limited to 4 per level
    const vague = cand.filter((a) => !ageState(a) && birthOf(a)).slice(0, 4);
    await pool(vague, 2, async (a) => { try { W(a).origin = await walletOrigin(a, 0, run, null); } catch (e) { if (e instanceof Cancelled) throw e; } });
    S.ageV = (S.ageV || 0) + 1;
    const fresh = cand.filter((a) => ageState(a) === 'fresh');
    for (const a of cand) { W(a).traced = ageState(a) || 'unknown'; if (ageState(a) === 'old') role(a, 'Lié, plus de 7 jours (non compté)'); }
    for (const a of fresh) role(a, 'Wallet de moins de 7 jours lié au créateur');
    const todo = fresh.filter((a) => !W(a).analyzed);
    const take = todo.slice(0, Math.max(0, S.depth.fresh - T.started));
    if (take.length < todo.length) { T.skipped += todo.length - take.length; T.capped = true; }
    T.started += take.length;
    await pool(take, 3, async (a) => { alive(run); await analyzeWallet(a, opts(`Wallet récent ${short(a)}`)); });
    wave = fresh.filter((a) => W(a).analyzed);
    render();
  }
  const all = [...S.W.values()].filter((w) => w.traced);
  const n = (k) => all.filter((w) => w.traced === k).length;
  Object.assign(T, { checked: all.length, fresh: n('fresh'), old: n('old'), unknown: n('unknown'), analyzed: all.filter((w) => w.traced === 'fresh' && w.analyzed).length });
  S.fresh = T;
  const msg = `${T.checked} wallets liés vérifiés sur ${T.levels} niveau${T.levels > 1 ? 'x' : ''} : ${T.fresh} de moins de 7 jours (${T.analyzed} analysés en entier), ${T.old} plus anciens écartés${T.unknown ? `, ${T.unknown} d'âge non établi` : ''}`;
  if (T.capped) st.warn(`${msg}. Limite atteinte : ${T.skipped} wallet${T.skipped > 1 ? 's' : ''} non exploré${T.skipped > 1 ? 's' : ''}. Le bouton « Continuer la traque » reprend ici.`); else st.done(`${msg}. Plus aucun wallet récent à suivre.`);
}

// First funding of the first buyers of the token (≈ 11 credits each, cached): shows buyers prepared by the creator.
async function earlyFunding(run) {
  if (!hasHelius() || !S.early.length) return;
  const list = [...new Set(S.early.map((e) => e.owner))].filter((a) => a !== mainWallet() && !isProgramish(a) && !labelKind(a) && !(S.W.get(a) && S.W.get(a).origin)).slice(0, S.depth.early || 0);
  if (!list.length) return;
  const st = step(`Premier financement des ${list.length} premiers acheteurs`);
  let found = 0;
  await pool(list, 3, async (a) => { try { const o = await walletOrigin(a, 0, run, null); W(a).origin = o; if (o.funder) found++; } catch (e) { if (e instanceof Cancelled) throw e; } });
  S.ageV = (S.ageV || 0) + 1;
  st.done(`${found} financement${found > 1 ? 's' : ''} identifié${found > 1 ? 's' : ''} sur ${list.length} premiers acheteurs`);
}

// Age of every wallet of the creator's group and of every wallet that created a related token (1 credit each).
async function groupAges(run) {
  if (!hasHelius() || !mainWallet()) return;
  const d = S.mode === 'token' ? devCluster() : null;
  const list = [...(d ? d.members.map((m) => m.addr) : []), ...[...S.related.values()].map((r) => r.creator)].filter((a) => a !== mainWallet() && !birthOf(a));
  const u = [...new Set(list)].slice(0, 100);
  if (!u.length) return;
  const st = step(`Âge de ${u.length} wallet${u.length > 1 ? 's' : ''} lié${u.length > 1 ? 's' : ''}`);
  await fetchAges(u, run);
  st.done(`${u.filter((a) => ageState(a) === 'fresh').length} de moins de 7 jours, ${u.filter((a) => ageState(a) === 'old').length} plus anciens`);
}

async function pool(items, n, fn) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); }));
}

// First funding of the biggest holders: shows which holders are tied to the creator (≈ 11 credits each, cached).
async function holdersFunding(run) {
  const n = S.depth.holders || 0;
  if (!n || !S.token || !(window.__mfStatus && window.__mfStatus.helius)) return;
  const hs = S.token.holders.filter((h) => h.owner && h.ownerKind === 'wallet' && !(S.W.get(h.owner) && S.W.get(h.owner).origin)).slice(0, n);
  if (!hs.length) return;
  const st = step(`Premier financement des ${hs.length} plus gros holders`);
  let done = 0, found = 0;
  const queue = [...hs];
  await Promise.all([0, 1, 2].map(async () => {
    while (queue.length) {
      const h = queue.shift();
      try { const o = await walletOrigin(h.owner, 0, run, null); W(h.owner).origin = o; if (o.funder) found++; }
      catch (e) { if (e instanceof Cancelled) throw e; }
      done++; st.update(`${done}/${hs.length}`);
    }
  }));
  st.done(`${found} financement${found > 1 ? 's' : ''} identifié${found > 1 ? 's' : ''} sur ${hs.length} holders`);
}

async function finalizeTokens(run) {
  for (const a of S.W.keys()) collectCreated(a);
  try {
    const keyW = new Set([...S.W.values()].filter((w) => w.analyzed).map((w) => w.addr));
    const real = edges().filter((e) => (keyW.has(e.from) || keyW.has(e.to)) && ((e.count > 0 && e.sol / e.count >= 0.2) || Object.keys(e.tokens).length)).flatMap((e) => [e.from, e.to]);
    await classifyAddrs([...walletRows().map((r) => r.addr), ...real].slice(0, 400), run);
  } catch (e) { if (e instanceof Cancelled) throw e; }
  if (S.mode === 'token') S.related.delete(S.target);
  const st = step('Noms des tokens trouvés dans les transactions');
  try { await enrichTokens(run); st.done(`${S.related.size} autre${S.related.size > 1 ? 's' : ''} token${S.related.size > 1 ? 's' : ''} créé${S.related.size > 1 ? 's' : ''} trouvé${S.related.size > 1 ? 's' : ''}`); }
  catch (e) { if (e instanceof Cancelled) throw e; st.fail(e); }
}

// ---------------------------------------------------------------- analysis over collected data
const labelKind = (a) => { const l = labelFor(a); return l ? l.kind : null; };
function labelFor(a) {
  if (S.labels.has(a)) return S.labels.get(a);
  const w = S.W.get(a); if (w && w.info && w.info.label) return w.info.label;
  if (S.det && S.det.input === a && S.det.label) return S.det.label;
  return null;
}

function edges() {
  if (S._E && S._Ek === S.txIndex.size) return S._E;
  S._Ek = S.txIndex.size; S._E = buildEdges(() => true);
  return S._E;
}
function edgesInPeriod() {
  const k = `${S.txIndex.size}:${F().period}`;
  if (S._EP && S._EPk === k) return S._EP;
  S._EPk = k; S._EP = buildEdges((t) => inPeriod(t.time));
  return S._EP;
}
function buildEdges(keep) {
  const E = new Map();
  for (const t of S.txIndex.values()) {
    if (!t.ok || !keep(t)) continue;
    for (const tr of t.transfers) {
      if (!tr.from || !tr.to || tr.from === tr.to || tr.kind !== 'transfer') continue;
      if (isDust(tr)) continue; // dust is spam, not a relation
      const k = `${tr.from}>${tr.to}`;
      let e = E.get(k);
      if (!e) { e = { from: tr.from, to: tr.to, sol: 0, tokens: {}, count: 0, sigs: [], first: Infinity, last: 0 }; E.set(k, e); }
      if (tr.asset === 'SOL') e.sol += tr.amount; else e.tokens[tr.asset] = (e.tokens[tr.asset] || 0) + (tr.amount || 0);
      if (!e.sigs.includes(t.signature)) { e.sigs.push(t.signature); e.count++; }
      if (t.time) { e.first = Math.min(e.first, t.time); e.last = Math.max(e.last, t.time); }
    }
  }
  return [...E.values()];
}

// ---------------------------------------------------------------- display filters (period, amount, asset)
const PERIODS = [[86400, '24 h'], [7 * 86400, '7 jours'], [30 * 86400, '30 jours'], [0, 'Tout']];
function F() { if (!S.f) S.f = { period: store.get('fPeriod', 7 * 86400), min: store.get('fMin2', 0.1), asset: store.get('fAsset', 'all'), trades: false, who: 'all', age: store.get('fAge', 'all'), wmin: 0, cat: 'all', open: store.get('fOpen', false) }; return S.f; }
const ageOK = (a) => F().age === 'all' || ageState(a) === F().age;
const nowS = () => Math.floor(Date.now() / 1000);
const inPeriod = (time) => { const p = F().period; return !p || !time || time >= nowS() - p; };
const periodText = () => ({ 86400: 'les dernières 24 h', 604800: 'les 7 derniers jours', 2592000: 'les 30 derniers jours' }[F().period] || 'tout l\'historique lu');
const FILTERED = new Set(['transfers', 'transactions', 'connections', 'exchanges', 'tokens']);
// One « Filtrer » button per view. It opens the filters that make sense for that view: period, amount in SOL,
// age of the wallets, and a few view-specific ones. Filters only change what is displayed, never the analysis.
const F_HAS = {
  period: ['transfers', 'transactions', 'connections', 'exchanges', 'tokens', 'evidence'],
  amt: ['transfers', 'transactions', 'connections', 'exchanges'],
  age: ['transfers', 'connections', 'wallets', 'tokens'],
};
function filtersBar(tab) {
  const f = F(), has = (k) => F_HAS[k].includes(tab);
  const sel = (id, cur, opts) => `<select id="${id}">${opts.map(([v, t]) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  const on = [];
  if (has('period') && f.period) on.push(PERIODS.find((x) => x[0] === f.period)[1]);
  if (has('amt') && f.min) on.push(`${String(f.min).replace('.', ',')} SOL et plus`);
  if (has('age') && f.age !== 'all') on.push(f.age === 'fresh' ? 'wallets de moins de 7 jours' : 'wallets de plus de 7 jours');
  if (tab === 'wallets' && f.wmin) on.push(`${String(f.wmin).replace('.', ',')} SOL échangés et plus`);
  if (tab === 'evidence' && f.cat !== 'all') on.push({ facts: 'faits vérifiés', links: 'liens indirects', hyp: 'hypothèses' }[f.cat]);
  if (tab === 'transfers' && f.asset !== 'all') on.push(f.asset === 'sol' ? 'SOL seulement' : 'tokens seulement');
  if (tab === 'transfers' && f.who !== 'all') on.push(`wallet ${short(f.who)}`);
  if (tab === 'transfers' && f.trades) on.push('avec achats et ventes');
  const head = `<button type="button" class="btn ${on.length ? 'secondary' : 'ghost'} sm f-btn" data-ftoggle="1" aria-expanded="${f.open}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18M6 12h12M10 19h4"/></svg>Filtrer${on.length ? ` · ${on.length}` : ''}</button>
    <span class="f-on">${on.length ? on.map((x) => `<span class="pill">${esc(x)}</span>`).join(' ') : '<span class="muted small">aucun filtre</span>'}</span>
    ${on.length ? '<button type="button" class="link small" data-freset="1">tout afficher</button>' : ''}`;
  if (!f.open) return `<div class="filters">${head}</div>`;
  const parts = [];
  if (has('period')) parts.push(`<div class="f-g"><span>Période</span><div class="seg" role="group" aria-label="Période">${PERIODS.map(([v, t]) => `<button type="button" data-period="${v}" class="${f.period === v ? 'on' : ''}">${t}</button>`).join('')}</div></div>`);
  if (has('amt')) parts.push(`<label class="f-g"><span>Nombre de SOL</span>${sel('fMin', f.min, [[0, 'tous, même les petits paiements'], [0.1, '0,1 SOL et plus'], [1, '1 SOL et plus'], [10, '10 SOL et plus'], [50, '50 SOL et plus']])}</label>`);
  if (has('age')) parts.push(`<label class="f-g"><span>Âge du wallet</span>${sel('fAge', f.age, [['all', 'tous'], ['fresh', 'moins de 7 jours'], ['old', 'plus de 7 jours']])}</label>`);
  if (tab === 'wallets') parts.push(`<label class="f-g"><span>SOL échangés avec ${S.mode === 'token' ? 'le créateur' : 'l\'adresse'}</span>${sel('fWmin', f.wmin, [[0, 'tous'], [0.1, '0,1 SOL et plus'], [1, '1 SOL et plus'], [10, '10 SOL et plus']])}</label>`);
  if (tab === 'evidence') parts.push(`<label class="f-g"><span>Type de preuve</span>${sel('fCat', f.cat, [['all', 'toutes'], ['facts', 'faits vérifiés et transferts directs'], ['links', 'financement commun et liens indirects'], ['hyp', 'hypothèses']])}</label>`);
  if (tab === 'transfers') parts.push(`<label class="f-g"><span>Actif</span>${sel('fAsset', f.asset, [['all', 'SOL et tokens'], ['sol', 'SOL seulement'], ['tok', 'tokens seulement']])}</label>
    <label class="f-g"><span>Wallet</span><select id="fWho"><option value="all">tous les wallets suivis</option>${keyWallets().map((w) => `<option value="${w}" ${f.who === w ? 'selected' : ''}>${esc((who(w) || ['Wallet'])[0])} · ${short(w)}</option>`).join('')}</select></label>
    <label class="f-g chk"><span>Trading</span><span><input type="checkbox" id="fTrades" ${f.trades ? 'checked' : ''}> inclure les achats et ventes sur DEX</span></label>`);
  return `<div class="filters open">${head}<div class="f-panel">${parts.join('')}</div></div>`;
}

// ---------------------------------------------------------------- plain-language names for addresses
const keyWallets = () => [...S.W.values()].filter((w) => w.analyzed).map((w) => w.addr);
// Addresses that receive many small SOL payments (under 0.05 SOL on average) from the followed wallets:
// trading-bot fees, tips and priority services. Not a link between wallets.
function feeLike() {
  return memo('fee', () => {
    const keys = new Set(keyWallets()), by = new Map();
    for (const e of edges()) { if (!keys.has(e.from) || !e.count) continue; const x = by.get(e.to) || { n: 0, sol: 0 }; x.n += e.count; x.sol += e.sol; by.set(e.to, x); }
    return new Set([...by].filter(([, x]) => x.n >= 3 && x.sol / x.n < 0.05).map(([a]) => a));
  });
}
function who(a) {
  const m = mainWallet();
  if (a === m) return [S.mode === 'token' ? 'Créateur' : 'Adresse analysée', 'main'];
  const up = [...upstream()], i = up.indexOf(a);
  if (i >= 0) return [i === 0 ? (S.mode === 'token' ? 'Financeur du créateur' : 'Financeur de l\'adresse') : `Financeur niveau ${i + 1}`, 'up'];
  const l = labelFor(a);
  if (l) return [l.name, l.kind === 'exchange' ? 'ex' : 'lab'];
  if (a === S.target) return ['Token analysé', 'lab'];
  if (isProgramish(a)) return ['Pool ou programme', 'prog'];
  if (feeLike().has(a)) return ['Frais ou pourboire de bot', 'prog'];
  if (ageState(a) === 'fresh') return ['Wallet récent (moins de 7 j)', 'fresh'];
  const w = S.W.get(a);
  if (w && w.analyzed) return ['Wallet lié', 'lab'];
  return null;
}
function whoCell(a) {
  const w = who(a);
  return `${addr(a)}${w ? `<div><span class="who ${w[1]}">${esc(w[0])}</span></div>` : ''}`;
}

// ---------------------------------------------------------------- Transferts: every real transfer of the followed wallets
function transferRows() {
  const f = F(), keys = new Set(keyWallets()), firstSig = new Map();
  for (const w of S.W.values()) { const g = w.origin && w.origin.funder; if (g && g.sig) firstSig.set(`${g.sig}>${w.addr}`, w.addr); }
  const rows = [];
  for (const t of S.txIndex.values()) {
    if (!t.ok || !inPeriod(t.time)) continue;
    const trade = t.type === 'Achat' || t.type === 'Vente' || t.type === 'Swap';
    if (trade && !f.trades) continue;
    for (const tr of t.transfers) {
      if (tr.kind !== 'transfer' || !tr.from || !tr.to || tr.from === tr.to || isDust(tr)) continue;
      if (!keys.has(tr.from) && !keys.has(tr.to)) continue;
      const sol = tr.asset === 'SOL';
      if ((f.asset === 'sol' && !sol) || (f.asset === 'tok' && sol)) continue;
      if (sol && tr.amount < f.min) continue;
      if (!f.trades && (isProgramish(tr.from) || isProgramish(tr.to))) continue;
      if (f.who !== 'all' && tr.from !== f.who && tr.to !== f.who) continue;
      if (f.age !== 'all' && !ageOK(tr.from) && !ageOK(tr.to)) continue;
      rows.push({ t, tr, trade, first: firstSig.has(`${t.signature}>${tr.to}`) });
    }
  }
  return rows.sort((x, y) => (y.t.time || 0) - (x.t.time || 0));
}
function meaning(r) {
  const { tr, t } = r, m = mainWallet();
  const lt = labelFor(tr.to), lf = labelFor(tr.from);
  if (lt && lt.kind === 'exchange') return `Dépôt sur ${lt.name}`;
  if (lf && lf.kind === 'exchange') return `Retrait depuis ${lf.name}`;
  if (r.first) return 'Premier financement : le tout premier fonds reçu par ce wallet';
  if (r.trade) return t.type;
  if (tr.asset === 'SOL' && feeLike().has(tr.to)) return 'Petit paiement : frais ou pourboire d\'un bot de trading';
  if (tr.asset !== 'SOL') return 'Transfert de token de wallet à wallet, sans DEX';
  if (tr.from === m) return S.mode === 'token' ? 'Le créateur envoie des SOL' : 'L\'adresse envoie des SOL';
  if (tr.to === m) return S.mode === 'token' ? 'Le créateur reçoit des SOL' : 'L\'adresse reçoit des SOL';
  return 'Transfert de SOL entre wallets';
}
function transfersSummary(rows) {
  const m = mainWallet(), out = [];
  const sum = (xs) => xs.reduce((a, r) => a + r.tr.amount, 0);
  const fees = rows.filter((r) => r.tr.asset === 'SOL' && !r.trade && feeLike().has(r.tr.to));
  const sol = rows.filter((r) => r.tr.asset === 'SOL' && !r.trade && !feeLike().has(r.tr.to));
  const W1 = S.mode === 'token' ? 'Le créateur' : 'L\'adresse';
  if (m) {
    const sent = sol.filter((r) => r.tr.from === m), got = sol.filter((r) => r.tr.to === m);
    const dest = new Set(sent.map((r) => r.tr.to)), fresh = [...dest].filter((a) => ageState(a) === 'fresh').length;
    if (sent.length) out.push(`${W1} a envoyé <b>${fmt(sum(sent))} SOL</b> à <b>${dest.size} wallet${dest.size > 1 ? 's' : ''}</b>${fresh ? `, dont ${fresh} de moins de 7 jours` : ''}.`);
    if (got.length) { const src = new Set(got.map((r) => r.tr.from)); out.push(`${W1} a reçu <b>${fmt(sum(got))} SOL</b> de <b>${src.size} wallet${src.size > 1 ? 's' : ''}</b>.`); }
  }
  const fu = rows.filter((r) => r.first);
  if (fu.length) out.push(`<b>${fu.length} wallet${fu.length > 1 ? 's ont reçu leur' : ' a reçu son'} tout premier financement</b> sur la période depuis un wallet suivi : ${fu.length > 1 ? 'ce sont des wallets neufs' : 'c\'est un wallet neuf'}.`);
  const dep = sol.filter((r) => { const l = labelFor(r.tr.to); return l && l.kind === 'exchange'; });
  if (dep.length) out.push(`<b>${fmt(sum(dep))} SOL</b> déposés sur ${[...new Set(dep.map((r) => labelFor(r.tr.to).name))].join(', ')} : la trace s'arrête là.`);
  const wd = sol.filter((r) => { const l = labelFor(r.tr.from); return l && l.kind === 'exchange'; });
  if (wd.length) out.push(`<b>${fmt(sum(wd))} SOL</b> retirés de ${[...new Set(wd.map((r) => labelFor(r.tr.from).name))].join(', ')}.`);
  if (fees.length) out.push(`<span class="muted">${fees.length} petit${fees.length > 1 ? 's' : ''} paiement${fees.length > 1 ? 's' : ''} (${fmt(sum(fees))} SOL) vers des services de frais ou de pourboires de bots : sans rapport avec un lien entre wallets.</span>`);
  const tok = rows.filter((r) => r.tr.asset !== 'SOL' && !r.trade);
  if (tok.length) out.push(`<b>${tok.length} transfert${tok.length > 1 ? 's' : ''} de tokens</b> de wallet à wallet sans passer par un DEX : une façon de déplacer des tokens sans laisser d'achat visible.`);
  return out;
}
function transfers() {
  const rows = transferRows();
  const intro = 'Les mouvements d\'argent des wallets suivis : qui a envoyé quoi à qui. C\'est ici que se voient les liens entre les wallets. Par défaut : paiements de 0,1 SOL ou plus, sans les achats et ventes sur DEX.';
  const lines = transfersSummary(rows);
  const top = `<section class="box brief"><h3>En clair, sur ${periodText()}</h3>${lines.length ? `<ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>` : `<p class="muted">${running() ? 'Lecture des transferts…' : 'Aucun transfert des wallets suivis sur cette période. Élargissez la période.'}</p>`}</section>`;
  if (!rows.length) return `${filtersBar('transfers')}${sectionHead('Transferts', intro)}${top}${convergenceBox()}`;
  return `${filtersBar('transfers')}${sectionHead('Transferts', intro, 'transfers')}${top}${convergenceBox()}
  <div class="tbl-wrap"><table class="tbl tr-l"><thead><tr><th>Quand</th><th>De</th><th></th><th>Vers</th><th class="r">Montant</th><th>Ce que c'est</th><th>Preuve</th></tr></thead><tbody>${rows.slice(0, 500).map((r) => `<tr class="${r.first ? 'hl' : ''}">
    <td>${fDate(r.t.time)}<div class="muted small">${fTime(r.t.time)}</div></td><td>${whoCell(r.tr.from)}</td><td class="arr">→</td><td>${whoCell(r.tr.to)}</td>
    <td class="r"><b>${fmt(r.tr.amount)}</b> ${esc(r.tr.asset === 'SOL' ? 'SOL' : tokName(r.tr.asset))}</td><td>${esc(meaning(r))}</td><td>${sigLink(r.t.signature, 4)}</td></tr>`).join('')}</tbody></table></div>
  ${rows.length > 500 ? `<p class="muted small">500 plus récents affichés sur ${rows.length} : le CSV contient tout.</p>` : ''}`;
}

// ---------------------------------------------------------------- launch: who bought first, and who paid for them
function launch() { return memo('launch', launch_); }
function launch_() {
  const c = mainWallet();
  if (S.mode !== 'token' || !S.creation || !S.creation.time || !S.token) return null;
  const d = devCluster(), grp = new Set(d ? d.members.map((m) => m.addr) : []), up = upstream(), supply = S.token.supply || 0;
  const buyers = S.early.filter((e) => !isProgramish(e.owner)).map((e) => {
    const o = S.W.get(e.owner) && S.W.get(e.owner).origin, f = (o && o.funder) || null;
    const linked = e.owner === c ? 'creator' : grp.has(e.owner) ? 'group' : f && (f.funder === c || grp.has(f.funder) || up.has(f.funder)) ? 'group' : null;
    return { ...e, dt: e.time - S.creation.time, share: supply ? e.amount / supply : null, funder: f, checked: !!o, linked };
  });
  const others = buyers.filter((b) => b.linked !== 'creator');
  const byF = new Map();
  for (const b of others) if (b.funder && !labelKind(b.funder.funder)) byF.set(b.funder.funder, [...(byF.get(b.funder.funder) || []), b.owner]);
  return { buyers, others, linked: others.filter((b) => b.linked), fast: others.filter((b) => b.dt <= 3), checked: others.filter((b) => b.checked).length,
    groups: [...byF].filter(([, l]) => new Set(l).size >= 2).map(([funder, l]) => ({ funder, buyers: [...new Set(l)] })),
    linkedShare: others.filter((b) => b.linked).reduce((x, b) => x + (b.share || 0), 0) };
}
function launchBox() {
  const L = launch();
  if (!L || !L.buyers.length) return '';
  const delay = (b) => (b.sameTxAsCreation ? 'dans la transaction de création' : b.dt <= 0 ? 'même seconde' : b.dt < 120 ? `+${b.dt} s` : `+${Math.round(b.dt / 60)} min`);
  return `<section class="box"><h3>Achats au lancement <span class="muted">${L.buyers.length} premiers acheteurs${L.linked.length ? ` · ${L.linked.length} relié${L.linked.length > 1 ? 's' : ''} au créateur` : ''}</span></h3>
  <p class="muted small">Wallets dont le solde de ce token a augmenté dans les premières transactions, avec l'origine de leurs fonds.${hasHelius() ? ` Premier financement vérifié pour ${L.checked} sur ${L.others.length}.` : ''} Acheter très vite est fréquent chez les bots : seul le financement relie un acheteur au créateur.</p>
  <div class="tbl-wrap in"><table class="tbl"><thead><tr><th>Wallet</th><th>Délai</th><th class="r">Reçu</th><th>Premier financement</th><th>Lien avec le créateur</th><th>Preuve</th></tr></thead><tbody>${L.buyers.map((b) => `<tr class="${b.linked ? 'hl' : ''}"><td>${whoCell(b.owner)}</td><td>${delay(b)}</td>
    <td class="r">${b.share != null ? pct1(b.share) : fmt(b.amount)}</td><td>${b.funder ? `${addr(b.funder.funder)}<div class="muted small">${fundAmt(b.funder)} · ${fDate(b.funder.time)}</div>` : `<span class="muted small">${b.linked === 'creator' ? '—' : b.checked ? 'non identifié' : 'non vérifié'}</span>`}</td>
    <td>${b.linked === 'creator' ? '<span class="who main">Créateur</span>' : b.linked ? '<span class="pill age-f">financé par le créateur ou ses wallets</span>' : '<span class="muted small">aucun lien trouvé</span>'}</td><td>${sigLink(b.sig, 4)}</td></tr>`).join('')}</tbody></table></div></section>`;
}

// ---------------------------------------------------------------- common destinations: where several followed wallets send their SOL
function convergence() {
  return memo('conv', () => {
    const keys = new Set(keyWallets().filter((a) => counted(a))), fee = feeLike(), by = new Map();
    for (const e of edges()) {
      if (!keys.has(e.from) || !e.count || e.sol / e.count < 0.2 || fee.has(e.to) || isProgramish(e.to) || labelKind(e.to) || e.to === S.target) continue;
      const x = by.get(e.to) || { addr: e.to, from: [], sol: 0, sigs: [] };
      x.from.push(e.from); x.sol += e.sol; x.sigs.push(e.sigs[0]); by.set(e.to, x);
    }
    return [...by.values()].filter((x) => x.from.length >= 2).sort((p, q) => q.from.length - p.from.length || q.sol - p.sol);
  });
}
function convergenceBox() {
  const C = convergence();
  if (!C.length) return '';
  return `<section class="box"><h3>Destinations communes <span class="muted">${C.length}</span></h3>
  <p class="muted small">Adresses qui reçoivent des SOL de plusieurs wallets suivis (0,2 SOL ou plus par transaction), sur tout l'historique lu. Quand des wallets séparés envoient leur argent au même endroit, c'est un lien plus parlant qu'une source commune — sans être une preuve.</p>
  <div class="tbl-wrap in"><table class="tbl"><thead><tr><th>Destination</th><th>Reçoit de</th><th class="r">Total</th><th>Preuves</th></tr></thead><tbody>${C.slice(0, 30).map((x) => `<tr><td>${whoCell(x.addr)}</td><td>${x.from.map((f) => `<span class="pill">${esc((who(f) || ['Wallet'])[0])} ${short(f)}</span>`).join(' ')}</td><td class="r"><b>${fmt(x.sol)}</b> SOL</td><td>${x.sigs.slice(0, 3).map((g) => sigLink(g, 4)).join(' ')}</td></tr>`).join('')}</tbody></table></div></section>`;
}

// ---------------------------------------------------------------- what became of the other tokens (Jupiter market data, estimated)
const usd = (x) => (x == null ? '—' : x >= 1e6 ? `${(x / 1e6).toFixed(1).replace('.', ',')} M$` : x >= 1e3 ? `${Math.round(x / 1e3)} k$` : `${Math.round(x)} $`);
function past() {
  const rel = [...S.related.values()].filter((r) => r.mint !== S.target && relCounted(r.creator)).filter((r) => { const l = tokenLink(r); return l && l.score >= 60; });
  const liq = (r) => { const m = S.meta[r.mint]; return m && m.liquidity != null ? m.liquidity : null; };
  const known = rel.filter((r) => liq(r) != null);
  return { n: rel.length, known: known.length, dead: known.filter((r) => liq(r) < 1000).length, alive: known.filter((r) => liq(r) >= 10000).length, unknown: rel.length - known.length };
}
function chainText() {
  const c = S.chainStop;
  if (!c) return '';
  const n = c.lvl || 0, lv = `${n} niveau${n > 1 ? 'x' : ''}`;
  if (c.why === 'exchange') return `La chaîne de financement remonte sur ${lv} jusqu'à <b>${esc(c.name)}</b> : les fonds viennent d'un exchange, la blockchain ne dit pas quel client les a retirés.`;
  if (c.why === 'label') return `La chaîne de financement remonte sur ${lv} jusqu'à ${esc(c.name)}.`;
  if (c.why === 'hub') return `La chaîne de financement remonte sur ${lv} et s'arrête à ${addr(c.at)}, qui a financé ${c.n} wallets dans les transactions lues : à cette échelle c'est le plus souvent un service ou un compte d'échange, la remontée s'arrête là.`;
  if (c.why === 'program') return `La chaîne de financement remonte sur ${lv} jusqu'à un programme (${addr(c.at)}).`;
  if (c.why === 'limit') return `La chaîne de financement a été remontée sur ${lv} et continue au-delà : limite de cette profondeur.`;
  if (c.why === 'none' && n) return `La chaîne de financement a été remontée jusqu'au bout : ${lv}, aucun financement plus ancien trouvé pour ${addr(c.at)}.`;
  return '';
}

// ---------------------------------------------------------------- dev fingerprint: rendering
const FRAC = { '0.25': '¼', '0.5': '½', '0.75': '¾', '1': '1' };
const patText = (p) => p.split('|').map((x) => FRAC[x] || x.replace('.', ',')).join(' · ');
const actText = (a) => (a && a.perDay != null ? ` <span class="muted">(≈ ${fmt(Math.round(a.perDay))} tx/jour${a.perDay > 100 ? ' : très active, sans doute un service' : ''})</span>` : '');
function fpLines(fp) {
  const L = [];
  if (fp.hopCount >= 2) L.push(`Avant le lancement, l'argent passe par <b>${fp.hopCount} wallets jetables</b>${fp.hopSeconds != null ? ` en ${fp.hopSeconds < 120 ? `${fp.hopSeconds} s` : `${Math.round(fp.hopSeconds / 60)} min`}` : ''}${fp.pattern ? ` · schéma des montants ${patText(fp.pattern)}` : ''}.`);
  else if (fp.hops && fp.hops.length) L.push(`Pas de chaîne de camouflage : le dev a été financé directement par ${addr(fp.hops[0].funder)}.`);
  const s = fp.source;
  if (fp.stop === 'source' && s) L.push(`Source des fonds en haut de la chaîne : ${addr(s.addr)}${actText(s.activity)} · ${sigLink(s.sig, 4)}`);
  else if (fp.stop === 'label' && s) L.push(`Les fonds viennent de <b>${esc(s.label)}</b> : ${s.kind === 'exchange' ? 'un exchange, la piste on-chain s\'arrête là' : 'adresse connue'}.`);
  else if (fp.stop === 'limit') L.push('Chaîne de camouflage plus longue que 14 wallets : remontée arrêtée.');
  else if (fp.stop === 'none') L.push('Haut de la chaîne atteint : aucun financement plus ancien.');
  else if (fp.stop === 'unknown') L.push('Remontée interrompue : l\'activité d\'un wallet de la chaîne n\'a pas pu être lue. Relancez l\'enquête pour réessayer.');
  for (const x of fp.cashout || []) L.push(`Après le lancement : <b>${fmt(x.amount)} SOL</b> envoyés à ${x.label ? `<b>${esc(x.label)}</b> ` : ''}${addr(x.to)}${actText(x.activity)} · ${sigLink(x.sig, 4)}`);
  if (!(fp.cashout || []).length) L.push('Après le lancement : aucun envoi de 0,5 SOL ou plus vers un wallet dans l\'historique lu.');
  return L;
}
function sigList(sigs) { return (sigs || []).filter(Boolean).slice(0, 2).map((x) => sigLink(x, 4)).join(' '); }
function devBox() {
  const dl = S.dl;
  if (S.mode !== 'token' || !dl) return '';
  if (dl.error || !dl.fp) return `<section class="box"><h3>Empreinte du dev</h3><p class="muted">${esc(dl.error || dl.reason || 'Indisponible.')}</p></section>`;
  const M = (dl.matches || []).filter((m) => m.score >= 40);
  return `<section class="box dev-fp"><h3>Empreinte du dev <span class="muted">comparée à ${fmt(dl.indexSize)} token${dl.indexSize > 1 ? 's' : ''} déjà analysé${dl.indexSize > 1 ? 's' : ''}</span></h3>
  <ul class="fp">${fpLines(dl.fp).map((l) => `<li>${l}</li>`).join('')}</ul>
  <h4>Autres tokens du même dev probable</h4>
  ${M.length ? `<div class="tbl-wrap in"><table class="tbl"><thead><tr><th>Token</th><th>Même dev</th><th>Traces communes</th><th>Créé le</th><th></th></tr></thead><tbody>${M.map((m) => { const c = m.score >= 80 ? 'l4' : m.score >= 60 ? 'l3' : 'l2'; return `<tr><td><b>${esc(nm(m.name || 'Nom inconnu'))}</b> <span class="muted">${esc(nm(m.symbol || '', 10))}</span><div>${addr(m.mint, { inv: false })}</div><div class="muted small">dev ${short(m.dev)}</div></td>
    <td><span class="lk ${c}"><b>${m.score} %</b><i><u style="width:${m.score}%"></u></i><em>${esc(m.level)}</em></span></td>
    <td class="why"><ol>${m.signals.map((x) => `<li>${esc(x.text)} ${sigList(x.sigs)}</li>`).join('')}</ol></td><td>${fDate(m.created)}</td><td><button class="btn ghost sm" data-inv="${m.mint}">Investiguer</button></td></tr>`; }).join('')}</tbody></table></div>`
    : `<p class="muted small">Aucun autre token avec ces traces dans la base. Elle s'agrandit à chaque token analysé sur MemeForensic.</p>`}
  <form class="cmp-f" id="cmpForm"><label class="small" for="cmpQ">Comparer avec un autre token</label><div><input id="cmpQ" class="inp" placeholder="CA d'un autre token" spellcheck="false" autocomplete="off"><button class="btn secondary sm" type="submit">Comparer</button></div></form>
  <p class="muted small">Un dev qui change de wallet garde souvent la même méthode : même chaîne de wallets jetables, même source de fonds, même destination après le lancement. Ces traces communes sont des indices, chacune avec sa transaction ; elles ne prouvent pas à elles seules qu'il s'agit de la même personne.</p></section>`;
}
function compareView() {
  const c = S.cmp;
  if (!c) return empty('Comparaison en cours : lecture des deux devs…');
  if (c.error && !(c.a && c.b)) return `<div class="alert err"><b>Comparaison impossible</b><p>${esc(c.error)}</p></div>`;
  const cls = c.score >= 80 ? 'high' : c.score >= 60 ? 'mid' : 'low';
  const side = (fp, tag) => `<section class="box"><h3>Token ${tag} · ${esc(nm(fp.name || 'Nom inconnu', 24))} <span class="muted">${esc(nm(fp.symbol || '', 10))}</span></h3>
    <p class="small">${addr(fp.mint, { inv: false })} · créé le ${fDT(fp.created)} par ${addr(fp.dev)}</p>
    <ul class="fp">${fpLines(fp).map((l) => `<li>${l}</li>`).join('')}</ul>
    <button class="btn ghost sm" data-inv="${fp.mint}">Enquête complète</button></section>`;
  return `<section class="box brief"><h3>Même dev ?</h3>
    <p class="verdict ${cls}">${c.signals.length ? `${esc(c.level)} : ${c.score} %` : 'Aucune trace commune trouvée'}</p>
    ${c.signals.length ? `<ul>${c.signals.map((x) => `<li>${esc(x.text)} ${sigList(x.sigs)}</li>`).join('')}</ul>` : '<p class="muted">Pas de transfert direct, pas de wallet commun, pas de source ni de destination commune, pas le même schéma de camouflage.</p>'}
    <p class="muted small">Score : chaque trace a un poids fixe (transfert direct 97 %, wallet jetable commun 95 %, même source 80 %, même destination 70 %, même schéma 50 % ; moins pour une adresse très active ou un exchange), combinés entre eux. C'est une estimation, pas une preuve.</p></section>
  <div class="two">${side(c.a, 'A')}${side(c.b, 'B')}</div>`;
}

// ---------------------------------------------------------------- overview: the whole investigation in a few sentences
function brief() {
  const m = mainWallet();
  if (!m || !S.finished && !S.W.get(m)) return '';
  const L = [], w = S.W.get(m), b = birthOf(m), f = w && w.origin && w.origin.funder;
  if (S.mode === 'token' && S.creation && S.creation.time) L.push(`<b>${esc(nm((S.token && S.token.name) || 'Ce token', 30))}</b> a été créé le ${fDT(S.creation.time)} par ${addr(m)}${b && b.exact ? `, un wallet qui existe depuis le ${fDate(b.time)}` : ''}.`);
  { const same = S.dl && (S.dl.matches || []).filter((m) => m.score >= 60);
    if (same && same.length) L.push(`<b>Même dev probable</b> que ${same.slice(0, 3).map((m) => `<b>${esc(nm(m.name || short(m.mint), 20))}</b> (${m.score} %)`).join(', ')}${same.length > 3 ? ` et ${same.length - 3} autre${same.length > 4 ? 's' : ''}` : ''} : mêmes traces de lancement, voir « Empreinte du dev ».`); }
  if (S.max && S.max.master) { const c = S.max.rows.filter((x) => x.verdict === 'confirmed').length, p = S.max.rows.filter((x) => x.verdict === 'probable').length;
    L.push(`Wallet principal du dev : ${addr(S.max.master.w)}${c + p ? ` · <b>${c} autre${c > 1 ? 's' : ''} token${c > 1 ? 's' : ''} confirmé${c > 1 ? 's' : ''}</b>${p ? ` et ${p} probable${p > 1 ? 's' : ''}` : ''}` : ''}.`); }
  if (f) L.push(`${S.mode === 'token' ? 'Le créateur' : 'Ce wallet'} a reçu ses premiers fonds de ${addr(f.funder)} : ${fundAmt(f)} le ${fDate(f.time)}.`);
  if (chainText()) L.push(chainText());
  { const la = launch(); if (la && la.linked.length) L.push(`<b>${la.linked.length} des ${la.others.length} premiers acheteurs</b> ${la.linked.length > 1 ? 'ont été financés' : 'a été financé'} par le créateur ou ses wallets${la.linkedShare > 0 ? ` (<b>${pct1(la.linkedShare)}</b> de la supply achetée au lancement)` : ''}.`); }
  if (S.fresh) L.push(`<b>${S.fresh.fresh} wallet${S.fresh.fresh > 1 ? 's' : ''} de moins de 7 jours</b> ${S.fresh.fresh > 1 ? 'sont reliés' : 'est relié'} au ${S.mode === 'token' ? 'créateur' : 'wallet'} par des transferts${S.fresh.old ? ` ; ${S.fresh.old} wallets liés plus anciens ne sont pas comptés` : ''}.`);
  const d = S.mode === 'token' ? devCluster() : null;
  if (d) L.push(`Le créateur et les wallets liés comptés détiennent <b>${pct1(d.total)}</b> de ce token${d.circ != null && d.pools > 0.05 ? ` (${pct1(d.circ)} hors pools)` : ''}.`);
  const rel = [...S.related.values()].filter((r) => r.mint !== S.target && relCounted(r.creator)).map((r) => tokenLink(r)).filter((l) => l && l.score >= 60);
  if (rel.length) { const p = past(); L.push(`Ils ont créé <b>${rel.length} autre${rel.length > 1 ? 's' : ''} token${rel.length > 1 ? 's' : ''}</b>, reliés par des transactions (lien de 60 % ou plus)${p.known ? ` : <b>${p.dead} sur ${p.known}</b> connus de Jupiter ont aujourd'hui moins de 1 000 $ de liquidité${p.alive ? `, ${p.alive} dépassent 10 000 $` : ''}` : ''} — <button class="link" data-goto="tokens">voir la liste</button>.`); }
  const more = S.finished && hasHelius() && ((S.fresh && S.fresh.capped) || (S.chainStop && S.chainStop.why === 'limit'));
  const v = !d ? null : d.level === 'high' ? ['high', 'Risque élevé : forte part du token entre les mains du créateur et de ses wallets.'] : d.level === 'mid' ? ['mid', 'À surveiller : part notable du token autour du créateur.'] : ['low', 'Pas de concentration anormale autour du créateur dans les données lues.'];
  if (!L.length) return '';
  return `<section class="box brief"><h3>En bref</h3><ul>${L.map((l) => `<li>${l}</li>`).join('')}</ul>${v ? `<p class="verdict ${v[0]}">${v[1]}</p>` : ''}
    <p class="muted small">Ce sont des faits lus sur la blockchain ; un lien financier ne prouve pas que deux wallets appartiennent à la même personne. <button class="link" data-goto="transfers">Voir les transferts</button></p>
    ${more ? `<p class="cont"><button class="btn secondary sm" data-continue="1">Continuer la traque</button> <span class="muted small">${S.fresh && S.fresh.capped ? `${S.fresh.skipped} wallet${S.fresh.skipped > 1 ? 's' : ''} lié${S.fresh.skipped > 1 ? 's' : ''} non exploré${S.fresh.skipped > 1 ? 's' : ''}` : 'la chaîne de financement continue'} · reprend sans relire ce qui est déjà lu · jusqu'à environ 700 crédits de plus</span></p>` : ''}</section>`;
}

function counterparties(addr) {
  const m = new Map();
  for (const e of edges()) {
    if (e.from !== addr && e.to !== addr) continue;
    const o = e.from === addr ? e.to : e.from;
    const c = m.get(o) || { addr: o, out: 0, in: 0, sigs: [], tokens: 0, first: Infinity, last: 0 };
    if (e.from === addr) c.out += e.sol; else c.in += e.sol;
    c.tokens += Object.keys(e.tokens).length;
    c.sigs.push(...e.sigs); c.first = Math.min(c.first, e.first); c.last = Math.max(c.last, e.last);
    m.set(o, c);
  }
  return [...m.values()].sort((a, b) => (b.in + b.out) - (a.in + a.out) || b.sigs.length - a.sigs.length);
}

function isKey(a) { const w = S.W.get(a); return w && (w.analyzed || a === S.target); }

// Relations with their evidence, from facts to hypotheses.
function relations() { return memo('rel', relations_); }
function relations_() {
  const R = [];
  const E = edges();
  const keys = [...S.W.values()].filter((w) => w.analyzed || w.addr === S.target).map((w) => w.addr);
  const keySet = new Set(keys);
  const solscanTx = (s) => s;
  if (S.creation && S.creation.status === 'found') {
    R.push({ cat: 'verified', a: S.creation.feePayer, b: S.target, title: 'A signé et payé la transaction de création du token',
      text: `L'adresse ${short(S.creation.feePayer)} a signé et payé les frais de la transaction qui a initialisé ce token. C'est un fait vérifiable ; cela ne prouve pas à lui seul qui contrôle le projet aujourd'hui.`, sigs: [S.creation.sig], time: S.creation.time });
  }
  for (const e of E) {
    if (!keySet.has(e.from) && !keySet.has(e.to)) continue;
    const amt = [e.sol ? `${fmt(e.sol)} SOL` : '', ...Object.entries(e.tokens).map(([m, v]) => `${fmt(v)} ${tokName(m)}`)].filter(Boolean).join(' + ');
    const ex = labelFor(e.to) && labelFor(e.to).kind === 'exchange' ? labelFor(e.to) : labelFor(e.from) && labelFor(e.from).kind === 'exchange' ? labelFor(e.from) : null;
    R.push({ cat: 'direct', a: e.from, b: e.to, title: ex ? (labelFor(e.to) === ex ? `Dépôt vers ${ex.name}` : `Retrait depuis ${ex.name}`) : 'Transfert direct',
      text: `${short(e.from)} a envoyé ${amt || 'des fonds'} à ${short(e.to)} en ${e.count} transaction${e.count > 1 ? 's' : ''}${e.first !== Infinity ? `, entre le ${fDate(e.first)} et le ${fDate(e.last)}` : ''}.`, sigs: e.sigs, time: e.last, amount: amt, edge: e });
  }
  // first funding
  for (const w of S.W.values()) {
    const f = w.origin && w.origin.funder;
    if (!f) continue;
    const l = labelFor(f.funder);
    R.push({ cat: 'direct', a: f.funder, b: w.addr, title: f.partial ? 'Plus ancien financement visible' : 'Premier financement',
      text: `${f.partial ? `Historique limité par le fournisseur : le plus ancien financement visible de ${short(w.addr)} venait de` : `Le premier financement de ${short(w.addr)} venait de`} ${l ? l.name : short(f.funder)} : ${fundAmt(f)} le ${fDT(f.time)}${f.kind ? ` (${f.kind.toLowerCase()})` : ''}.${w.origin.method === 'helius' && w.origin.ff.verified ? ' Lu dans l\'historique chronologique complet : aucune transaction réussie plus ancienne.' : ''}${l && l.kind === 'exchange' ? ' Retrait depuis un exchange : la blockchain ne permet pas de savoir quel client l\'a demandé.' : ''}`, sigs: [f.sig], time: f.time });
  }
  // shared funding
  const byFunder = new Map();
  for (const w of S.W.values()) { const f = w.origin && w.origin.funder; if (f && !f.partial) { const L = byFunder.get(f.funder) || []; L.push({ w: w.addr, f }); byFunder.set(f.funder, L); } }
  for (const [fu, L] of byFunder) {
    if (L.length < 2) continue;
    const l = labelFor(fu);
    if (l && l.kind === 'exchange') {
      R.push({ cat: 'unknown', a: fu, b: L.map((x) => x.w).join(','), title: `Premier financement par le même exchange (${l.name})`,
        text: `${L.length} wallets ont reçu leur premier SOL depuis ${l.name}. Ce n'est pas un lien : des millions d'utilisateurs retirent depuis ce même wallet d'exchange.`, sigs: L.map((x) => x.f.sig) });
    } else {
      R.push({ cat: 'shared', a: fu, b: L.map((x) => x.w).join(','), title: 'Financement commun',
        text: `${L.map((x) => short(x.w)).join(', ')} ont tous reçu leur premier SOL depuis la même adresse ${short(fu)}. Les fonds ont une source commune ; cela ne prouve pas que les wallets appartiennent à la même personne.`, sigs: L.map((x) => x.f.sig) });
    }
  }
  // indirect: wallet that received funds from an address connected to the target
  const C = S.mode === 'token' ? (S.creation && S.creation.feePayer) : S.target;
  if (C && S.mode !== 'signature') {
    const direct = new Set(); for (const e of E) { if (e.from === C) direct.add(e.to); if (e.to === C) direct.add(e.from); }
    const seen = new Set();
    for (const e of E) {
      if (!direct.has(e.from) || e.to === C || direct.has(e.to) || seen.has(e.to) || labelKind(e.from) || labelKind(e.to)) continue;
      seen.add(e.to);
      const link = E.find((x) => (x.from === C && x.to === e.from) || (x.to === C && x.from === e.from));
      R.push({ cat: 'indirect', a: C, b: e.to, via: e.from, title: 'Relation indirecte',
        text: `${short(e.to)} a reçu des fonds de ${short(e.from)}, une adresse elle-même en lien direct avec l'adresse analysée${C !== S.target ? ' (le créateur du token)' : ''}.`, sigs: [...(link ? link.sigs.slice(0, 2) : []), ...e.sigs.slice(0, 2)], time: e.last });
      if (seen.size > 40) break;
    }
  }
  for (const f of fanouts()) R.push({ cat: 'shared', a: f.from, b: f.to.map((x) => x.addr).join(','), title: `Même montant envoyé à ${f.to.length} wallets`,
    text: `${short(f.from)} a envoyé exactement ${fmt(f.amount)} SOL à ${f.to.map((x) => short(x.addr)).join(', ')}. Ces wallets ont donc une source de fonds commune ; cela ne prouve pas qu'ils appartiennent à la même personne.`, sigs: f.to.map((x) => x.sig) });
  // exchange matches: hypotheses only
  for (const m of exchangeMatches()) R.push({ cat: 'probable', a: m.dep.from, b: m.wd.to, title: `Correspondance possible via ${m.ex}`,
    text: `${short(m.dep.from)} a déposé ${fmt(m.dep.amount)} SOL sur ${m.ex}, puis ${short(m.wd.to)} a retiré ${fmt(m.wd.amount)} SOL du même exchange ${m.gap}. Montants et horaires proches : c'est une hypothèse, pas une preuve que ce sont les mêmes fonds.`, sigs: [m.dep.sig, m.wd.sig] });
  for (const p of lookalikes()) R.push({ cat: 'hypothesis', a: p.fake, b: p.real, title: 'Adresse imitée (empoisonnement probable)',
    text: `${p.fake} ressemble à ${p.real} (mêmes 4 premiers caractères et même fin) et n'a envoyé que des montants infimes. C'est le schéma classique de l'empoisonnement d'adresse ; ce n'est pas une relation financière.`, sigs: [p.sig] });
  // bridges
  for (const t of S.txIndex.values()) if (t.type === 'Bridge' || t.programs.some((p) => /Wormhole|deBridge/.test(p.name))) {
    R.push({ cat: 'unknown', a: t.feePayer, b: '', title: 'Passage par un bridge', text: `Transaction via ${t.programs.filter((p) => /Wormhole|deBridge/.test(p.name)).map((p) => p.name).join(', ')}. Les fonds quittent Solana : la transaction d'arrivée sur l'autre réseau n'est pas reliée automatiquement.`, sigs: [t.signature], time: t.time });
  }
  return R;
}

function exchangeFlows() {
  const out = [];
  for (const t of S.txIndex.values()) {
    if (!t.ok) continue;
    for (const tr of t.transfers) {
      if (tr.kind !== 'transfer' || !tr.from || !tr.to) continue;
      const lt = labelFor(tr.to), lf = labelFor(tr.from);
      if (lt && lt.kind === 'exchange') out.push({ dir: 'Dépôt', ex: lt.name, from: tr.from, to: tr.to, amount: tr.amount, asset: tr.asset, sig: t.signature, time: t.time });
      else if (lf && lf.kind === 'exchange') out.push({ dir: 'Retrait', ex: lf.name, from: tr.from, to: tr.to, amount: tr.amount, asset: tr.asset, sig: t.signature, time: t.time });
    }
  }
  const seen = new Set();
  return out.filter((f) => { const k = f.sig + f.from + f.to + f.amount; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => (b.time || 0) - (a.time || 0));
}

function exchangeMatches() {
  const F = exchangeFlows().filter((f) => f.asset === 'SOL' && f.amount >= 0.5);
  const deps = F.filter((f) => f.dir === 'Dépôt'), wds = F.filter((f) => f.dir === 'Retrait');
  const M = [];
  for (const d of deps) for (const w of wds) {
    if (d.ex !== w.ex || w.to === d.from || !d.time || !w.time) continue;
    const gap = w.time - d.time;
    if (gap <= 0 || gap > 48 * 3600) continue;
    const diff = Math.abs(w.amount - d.amount) / d.amount;
    if (diff > 0.02) continue;
    M.push({ ex: d.ex, dep: d, wd: w, diff, gap: gap < 3600 ? `${Math.round(gap / 60)} min plus tard` : `${(gap / 3600).toFixed(1)} h plus tard` });
  }
  return M.slice(0, 30);
}

// Look-alike addresses: same first and last 4 characters as a real counterparty, usually seen
// through tiny "dust" transfers meant to get copied by mistake (address poisoning).
function lookalikes() {
  if (S._LA && S._LAk === S.txIndex.size) return S._LA;
  const keys = new Set([...S.W.values()].filter((w) => w.analyzed).map((w) => w.addr));
  const real = new Set(), dust = new Map();
  for (const t of S.txIndex.values()) {
    if (!t.ok) continue;
    for (const tr of t.transfers) {
      if (!tr.from || !tr.to) continue;
      const touch = keys.has(tr.from) ? tr.to : keys.has(tr.to) ? tr.from : null;
      if (!touch) continue;
      if (isDust(tr)) { if (!dust.has(touch)) dust.set(touch, t.signature); }
      else real.add(touch);
    }
  }
  const out = [];
  // same first 4 characters and at least the same last 2: a chance coincidence is about 1 in 37 billion
  const byPre = new Map(); for (const r of real) { const k = r.slice(0, 4); if (!byPre.has(k)) byPre.set(k, []); byPre.get(k).push(r); }
  for (const [d, s] of dust) {
    if (real.has(d)) continue;
    const r = (byPre.get(d.slice(0, 4)) || []).find((x) => x !== d && x.slice(-2) === d.slice(-2));
    if (r) out.push({ fake: d, real: r, sig: s });
  }
  S._LAk = S.txIndex.size; S._LA = out;
  return out;
}

// Same exact SOL amount sent by one analyzed wallet to several different wallets (a fact, often used to prepare buying wallets).
const memoKey = () => `${S.txIndex.size}:${S.W.size}:${[...S.W.values()].filter((w) => w.analyzed).length}:${Object.keys(S.kinds).length}:${S.creation ? 1 : 0}:${S.ageV || 0}`;
function memo(name, fn) { const k = memoKey(); if (S['_m' + name] && S['_mk' + name] === k) return S['_m' + name]; const v = fn(); S['_m' + name] = v; S['_mk' + name] = k; return v; }
function fanouts() { return memo('fan', fanouts_); }
function fanouts_() {
  const out = [];
  for (const w of S.W.values()) {
    if (!w.analyzed) continue;
    const by = new Map();
    for (const e of edges()) if (e.from === w.addr && e.sol > 0.05 && !labelKind(e.to) && S.kinds[e.to] && S.kinds[e.to].kind === 'wallet') {
      for (const sig of e.sigs) {
        const t = S.txIndex.get(sig); if (!t) continue;
        for (const tr of t.transfers) if (tr.from === w.addr && tr.to === e.to && tr.asset === 'SOL' && tr.amount > 0.05) {
          const k = tr.amount.toFixed(4); const g = by.get(k) || new Map(); if (!g.has(tr.to)) g.set(tr.to, { sig, time: t.time }); by.set(k, g);
        }
      }
    }
    for (const [amt, g] of by) if (g.size >= 3) out.push({ from: w.addr, amount: Number(amt), to: [...g.entries()].map(([a, v]) => ({ addr: a, ...v })) });
  }
  return out.sort((a, b) => b.to.length - a.to.length);
}

// The creator's group: wallets tied to the creator by funding or direct transfers, and what they hold of the token.
// These are on-chain links, not proof of common ownership.
function devCluster() { return memo('dev', devCluster_); }
function devCluster_() {
  const c = S.mode === 'token' && S.creation && S.creation.feePayer;
  if (!c || !S.token) return null;
  const M = new Map();
  const add = (a, why, sig) => {
    if (!a || a === S.target || labelKind(a) || isProgramish(a)) return;
    const m = M.get(a) || { addr: a, why: [], sigs: [] };
    if (!m.why.includes(why)) m.why.push(why);
    if (sig && !m.sigs.includes(sig)) m.sigs.push(sig);
    M.set(a, m);
  };
  add(c, 'Créateur du token', S.creation.sig);
  let cur = c;
  for (let i = 0; i < 4; i++) {
    const f = S.W.get(cur) && S.W.get(cur).origin && S.W.get(cur).origin.funder;
    if (!f || f.partial || labelKind(f.funder)) break;
    add(f.funder, i ? 'Chaîne de financement du créateur' : 'A financé le créateur', f.sig);
    cur = f.funder;
  }
  const isWallet = (a) => S.kinds[a] && S.kinds[a].kind === 'wallet';
  for (const e of edges()) {
    // real funding only: at least 0.2 SOL per transaction on average. Many small payments to the same address are
    // fees or tips (trading bots, priority fee services), not a link between wallets.
    const real = e.count > 0 && e.sol / e.count >= 0.2;
    if (e.from === c && real && isWallet(e.to)) add(e.to, `Financé par le créateur (${fmt(e.sol)} SOL)`, e.sigs[0]);
    if (e.from === c && e.tokens[S.target] > 0 && (isWallet(e.to) || (S.token.holders.find((h) => h.owner === e.to) || {}).ownerKind === 'wallet')) add(e.to, 'A reçu le token directement du créateur', e.sigs[0]);
    if (e.to === c && real && isWallet(e.from)) add(e.from, `A envoyé ${fmt(e.sol)} SOL au créateur`, e.sigs[0]);
  }
  for (let pass = 0; pass < 2; pass++) for (const w of S.W.values()) {
    const f = w.origin && w.origin.funder;
    if (f && !f.partial && M.has(f.funder) && w.addr !== c) add(w.addr, `Premier financement par ${short(f.funder)}, ${f.funder === c ? 'le créateur' : 'lié au créateur'}`, f.sig);
  }
  const supply = S.token.supply || 0;
  const held = new Map(S.token.holders.filter((h) => h.owner).map((h) => [h.owner, h.share || 0]));
  const shareOf = (a) => {
    if (held.has(a)) return held.get(a);
    const w = S.W.get(a); const h = w && w.info && w.info.holdings.find((x) => x.mint === S.target);
    return h && supply ? h.amount / supply : 0;
  };
  const members = [...M.values()].map((m) => ({ ...m, share: shareOf(m.addr), creator: m.addr === c, counted: counted(m.addr) })).sort((x, y) => y.counted - x.counted || y.share - x.share || y.creator - x.creator);
  const ok = members.filter((m) => m.counted), out = members.filter((m) => !m.counted);
  const total = ok.reduce((a, m) => a + m.share, 0);
  const pools = S.token.holders.filter((h) => h.ownerKind === 'programme').reduce((a, h) => a + (h.share || 0), 0);
  const circ = pools < 0.98 ? total / (1 - pools) : null;
  const holding = ok.filter((m) => m.share > 0);
  const level = total >= 0.2 || (circ != null && circ >= 0.3 && total >= 0.03) ? 'high' : total >= 0.08 || (circ != null && circ >= 0.15 && total >= 0.02) ? 'mid' : 'low';
  const checked = S.token.holders.filter((h) => h.ownerKind === 'wallet' && S.W.get(h.owner) && S.W.get(h.owner).origin).length;
  return { creator: c, members, total, circ, pools, holding, linked: ok.length - 1, ignored: out.length, ignoredShare: out.reduce((a, m) => a + m.share, 0), level, checked, wallets: S.token.holders.filter((h) => h.ownerKind === 'wallet').length };
}
const pct1 = (x) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0).replace('.', ',')} %`;
function rugBanner() {
  const d = devCluster();
  if (!d || d.level === 'low') return '';
  const others = d.holding.filter((m) => !m.creator).length;
  return `<div class="alert rug ${d.level}"><b>${d.level === 'high' ? 'Attention : possible rug' : 'À surveiller : concentration autour du créateur'}</b>
    <p>Le créateur${others ? ` et ${others} wallet${others > 1 ? 's' : ''} lié${others > 1 ? 's' : ''}` : ''} détien${others ? 'nent' : 't'} <strong>${pct1(d.total)}</strong> du token${d.circ != null && d.pools > 0.05 ? ` (<strong>${pct1(d.circ)}</strong> de ce qui n'est pas dans un pool)` : ''}. ${d.linked} wallet${d.linked > 1 ? 's de moins de 7 jours sont liés' : ' de moins de 7 jours est lié'} au créateur par un financement ou un transfert direct.</p>
    <p class="small">C'est un indice tiré des transactions, pas une preuve : un lien financier ne prouve pas que ces wallets appartiennent à la même personne. Le détail et les preuves sont dans « Groupe du créateur » ci-dessous.</p></div>`;
}
function clusterBox() {
  const d = devCluster();
  if (!d) return '';
  const n = d.linked + 1;
  return `<section class="box"><h3>Groupe du créateur <span class="muted">${n} adresse${n > 1 ? 's' : ''} comptée${n > 1 ? 's' : ''} · ${pct1(d.total)} du token</span></h3>
  <p class="muted small">Wallets reliés au créateur par un premier financement, un envoi de SOL ou un transfert direct du token.${hasHelius() ? ` Seuls le créateur et les wallets dont la première transaction date de moins de 7 jours avant la création du token (ou d'après) sont comptés.${d.ignored ? ` ${d.ignored} wallet${d.ignored > 1 ? 's liés plus anciens ou d\'âge non vérifié ne sont pas comptés' : ' lié plus ancien ou d\'âge non vérifié n\'est pas compté'}${d.ignoredShare > 0 ? ` (${pct1(d.ignoredShare)} du token)` : ''}.` : ''}` : ' Âge des wallets non vérifiable sans historique complet : tous sont comptés.'} ${d.checked} des ${d.wallets} plus gros holders ont eu leur premier financement vérifié.</p>
  <div class="tbl-wrap in"><table class="tbl"><thead><tr><th>Adresse</th><th>Lien observé</th><th class="r">Part du token</th><th>Preuve</th></tr></thead><tbody>${d.members.map((m) => `<tr class="${m.counted ? '' : 'dim'}"><td>${addr(m.addr)}</td><td>${m.why.map((w) => `<span class="pill">${esc(w)}</span>`).join(' ')} ${agePill(m.addr)}</td><td class="r ${m.counted && m.share >= 0.05 ? 'neg' : ''}">${m.share > 0 ? pct1(m.share) : '—'}</td><td>${m.sigs.slice(0, 2).map((x) => sigLink(x, 4)).join(' ') || '—'}</td></tr>`).join('')}</tbody></table></div></section>`;
}

function risks() {
  const R = [];
  { const d = devCluster(); if (d && d.level !== 'low') R.push({ lvl: d.level, text: `${d.level === 'high' ? 'Possible rug : le' : 'Le'} créateur et les wallets qui lui sont liés détiennent ${pct1(d.total)} du token${d.circ != null && d.pools > 0.05 ? ` (${pct1(d.circ)} hors pools)` : ''}.` }); }
  for (const f of fanouts()) R.push({ lvl: f.to.length >= 5 ? 'high' : 'mid', text: `${short(f.from)} a envoyé exactement ${fmt(f.amount)} SOL à ${f.to.length} wallets différents. Ce schéma sert souvent à préparer des wallets d'achat ; il montre une source commune, pas qui contrôle ces wallets.` });
  const t = S.token;
  if (t) {
    if (t.mintAuthority) R.push({ lvl: 'high', text: `L'autorité de mint est encore active (${short(t.mintAuthority)}) : de nouveaux tokens peuvent être créés.` });
    else R.push({ lvl: 'ok', text: 'Autorité de mint révoquée : la supply ne peut plus augmenter.' });
    if (t.freezeAuthority) R.push({ lvl: 'high', text: `L'autorité de freeze est active (${short(t.freezeAuthority)}) : des comptes peuvent être gelés.` });
    const wallets = t.holders.filter((h) => h.ownerKind === 'wallet');
    const top10 = wallets.slice(0, 10).reduce((s, h) => s + (h.share || 0), 0);
    if (wallets.length) R.push({ lvl: top10 > 0.3 ? 'high' : top10 > 0.15 ? 'mid' : 'ok', text: `Les 10 plus gros wallets (hors pools et programmes) détiennent ${pct(top10)} de la supply.` });
    if (S.creation && S.creation.feePayer) {
      const c = S.creation.feePayer;
      const held = t.holders.find((h) => h.owner === c);
      if (held) R.push({ lvl: 'mid', text: `Le signataire de la création détient encore ${pct(held.share)} de la supply.` });
      const L = S.lists.get(c);
      const sells = L ? L.items.filter((x) => x.type === 'Vente' && x.focusTokens && x.focusTokens[S.target] < 0) : [];
      if (sells.length) R.push({ lvl: 'mid', text: `Le signataire de la création a vendu ce token dans ${sells.length} transaction${sells.length > 1 ? 's' : ''} parmi celles analysées.` });
    }
  }
  { const la = lookalikes();
    if (la.length === 1) R.push({ lvl: 'mid', text: `${la[0].fake.slice(0, 6)}…${la[0].fake.slice(-6)} imite ${la[0].real.slice(0, 6)}…${la[0].real.slice(-6)} (mêmes premiers caractères et même fin) et n'a envoyé que de la poussière : probable empoisonnement d'adresse. Ne copiez jamais une adresse depuis l'historique.` });
    else if (la.length > 1) R.push({ lvl: 'mid', text: `${la.length} adresses imitent de vraies contreparties (mêmes premiers caractères et même fin) et n'envoient que de la poussière : probable empoisonnement d'adresse. Ne copiez jamais une adresse depuis l'historique. Détail dans l'onglet Evidence.` }); }
  { const same = S.dl && (S.dl.matches || []).filter((m) => m.score >= 60);
    if (same && same.length) R.push({ lvl: 'high', text: `${same.length} autre${same.length > 1 ? 's' : ''} token${same.length > 1 ? 's' : ''} déjà analysé${same.length > 1 ? 's' : ''} ${same.length > 1 ? 'portent' : 'porte'} les mêmes traces de lancement que ce dev (même source, même destination ou même chaîne de camouflage).` });
    if (S.dl && S.dl.fp && S.dl.fp.hopCount >= 3) R.push({ lvl: 'mid', text: `Le dev a été financé à travers ${S.dl.fp.hopCount} wallets jetables juste avant le lancement : une façon de cacher d'où vient l'argent.` }); }
  { const la = launch();
    if (la && la.linked.length) R.push({ lvl: la.linked.length >= 2 ? 'high' : 'mid', text: `${la.linked.length} des ${la.others.length} premiers acheteurs ${la.linked.length > 1 ? 'ont été financés' : 'a été financé'} par le créateur ou ses wallets${la.linkedShare > 0 ? ` (${pct1(la.linkedShare)} de la supply achetée au lancement)` : ''}.` });
    if (la) for (const g of la.groups) if (g.funder !== mainWallet()) R.push({ lvl: 'mid', text: `${g.buyers.length} premiers acheteurs ont reçu leur premier financement de la même adresse (${short(g.funder)}).` });
    if (la && la.fast.length >= 3) R.push({ lvl: 'info', text: `${la.fast.length} wallets ont acheté dans les 3 secondes après la création : bots de sniping ou wallets préparés à l'avance.` });
    const cv = convergence(); if (cv.length) R.push({ lvl: 'mid', text: `${cv.length} adresse${cv.length > 1 ? 's reçoivent' : ' reçoit'} des SOL de plusieurs wallets suivis (destination commune) : voir Transferts.` });
    const p = past(); if (p.known >= 3) R.push({ lvl: p.dead / p.known >= 0.8 ? 'high' : 'info', text: `Sur ${p.known} autres tokens liés connus de Jupiter, ${p.dead} ont aujourd'hui moins de 1 000 $ de liquidité${p.unknown ? ` ; ${p.unknown} autres sont inconnus de Jupiter` : ''}.` });
    if (S.chainStop && chainText()) R.push({ lvl: 'info', text: chainText().replace(/<[^>]+>/g, '').replace(/\s+/g, ' ') }); }
  { const relA = [...S.related.values()].filter((r) => r.mint !== S.target); const relC = relA.filter((r) => relCounted(r.creator)); const older = relA.length - relC.length;
    const rel = relC.map((r) => tokenLink(r)).filter(Boolean);
    if (older > 0) R.push({ lvl: 'info', text: `${older} autre${older > 1 ? 's' : ''} token${older > 1 ? 's' : ''} créé${older > 1 ? 's' : ''} par d'autres wallets liés de plus de 7 jours ou d'âge non vérifié : non compté${older > 1 ? 's' : ''} (visible${older > 1 ? 's' : ''} dans Related Tokens).` });
    if (S.fresh && S.fresh.fresh) { const L = links(); const fr = [...S.W.values()].filter((w) => w.addr !== L.main && w.roles.has('Wallet de moins de 7 jours lié au créateur')); const strong = fr.filter((w) => L.by.has(w.addr) && L.by.get(w.addr).p >= 0.6).length, rest = fr.length - strong;
      if (strong) R.push({ lvl: strong >= 5 ? 'high' : 'mid', text: `${strong} wallet${strong > 1 ? 's' : ''} de moins de 7 jours ${strong > 1 ? 'ont' : 'a'} un lien fort avec le créateur (60 % ou plus : financement ou transferts directs).` });
      if (rest) R.push({ lvl: 'info', text: `${rest} autre${rest > 1 ? 's' : ''} wallet${rest > 1 ? 's' : ''} de moins de 7 jours ${rest > 1 ? 'sont reliés' : 'est relié'} au créateur par une chaîne plus longue ou plus faible (${S.fresh.checked} wallets liés vérifiés au total).` }); }
    const same = rel.filter((l) => l.same).length, strong = rel.filter((l) => !l.same && l.score >= 60).length, weak = rel.length - same - strong;
    if (same) R.push({ lvl: same >= 3 ? 'high' : 'mid', text: `Le même wallet a créé ${same} autre${same > 1 ? 's' : ''} token${same > 1 ? 's' : ''} dans les transactions analysées.` });
    if (strong) R.push({ lvl: strong >= 3 ? 'high' : 'mid', text: `${strong} autre${strong > 1 ? 's' : ''} token${strong > 1 ? 's ont été créés' : ' a été créé'} par des wallets très liés au créateur (lien estimé à 60 % ou plus) : voir Related Tokens.` });
    if (weak > 0) R.push({ lvl: 'info', text: `${weak} token${weak > 1 ? 's' : ''} créé${weak > 1 ? 's' : ''} par des wallets au lien plus faible avec le créateur.` }); }
  for (const w of S.W.values()) {
    const f = w.origin && w.origin.funder;
    if (f && (w.addr === S.target || (S.creation && w.addr === S.creation.feePayer))) {
      const l = labelFor(f.funder);
      R.push({ lvl: 'info', text: `${short(w.addr)} a été financé au départ ${l ? `par ${l.name} (retrait d'exchange)` : `par ${short(f.funder)}`} : ${fundAmt(f)} le ${fDate(f.time)}.` });
    }
  }
  return R;
}

const tokName = (m) => (m === 'SOL' ? 'SOL' : KNOWN[m] ? KNOWN[m] : (S.meta[m] && nm(S.meta[m].symbol || S.meta[m].name, 16)) || (S.token && m === S.target && (S.token.symbol || S.token.name)) || short(m));

// ---------------------------------------------------------------- rendering
function typeLabel(d) {
  return ({ token: `Token${d.name ? ` · ${d.name}${d.symbol ? ` (${d.symbol})` : ''}` : ''}`, wallet: d.accountExists === false ? 'Wallet (aucun compte actif)' : `Wallet · ${fmt(d.balance)} SOL`, signature: `Signature de transaction · ${d.status || ''}`,
    exchange: `Exchange · ${d.label && d.label.name}`, program: `Programme${d.programName ? ` · ${d.programName}` : ''}`, 'program-account': `Compte de programme${d.ownerProgramName ? ` · ${d.ownerProgramName}` : ''}`, 'token-account': 'Compte de token' })[d.type] || d.type;
}

const SVC_COLOR = { Binance: '#f0b90b', Coinbase: '#1652f0', Kraken: '#7132f5', OKX: '#e6e6e6', Bybit: '#f7a600', KuCoin: '#23af91', 'Gate.io': '#2354e6', Gate: '#2354e6', MEXC: '#1972f5', Bitget: '#00c8d7', HTX: '#2aa8e0', 'Crypto.com': '#1199fa', Robinhood: '#00c805' };
// Official icon of each service, loaded from the service's own website (never copied or redrawn here).
// If the icon cannot be loaded, the coloured initial is shown instead.
const SVC_SITE = { Binance: 'www.binance.com', Coinbase: 'www.coinbase.com', Kraken: 'www.kraken.com', OKX: 'www.okx.com', Bybit: 'www.bybit.com', KuCoin: 'www.kucoin.com', Gate: 'www.gate.com', 'Gate.io': 'www.gate.com', MEXC: 'www.mexc.com', Bitget: 'www.bitget.com', HTX: 'www.htx.com', 'Crypto.com': 'crypto.com', Robinhood: 'robinhood.com' };
const svcDead = new Set();
const KIND_TEXT = { exchange: 'Exchange', bridge: 'Bridge', privacy: 'Service de confidentialité', program: 'Programme' };
function svcBadge(l, big) {
  const base = String(l.name || '?').split(/[\s·(]/)[0];
  const col = SVC_COLOR[base] || SVC_COLOR[l.name] || (l.kind === 'privacy' ? '#b46cff' : l.kind === 'bridge' ? '#5ec8ff' : '#93a4bd');
  const site = SVC_SITE[base] || SVC_SITE[l.name];
  const mono = `<i style="background:${col}">${esc(base.charAt(0).toUpperCase())}</i>`;
  const icon = site && !svcDead.has(site) ? `<img class="svc-logo" src="https://${site}/favicon.ico" alt="" loading="lazy" referrerpolicy="no-referrer" data-site="${site}" data-col="${col}" data-ch="${esc(base.charAt(0).toUpperCase())}">` : mono;
  return `<span class="svc ${l.kind}${big ? ' big' : ''}" title="${esc(KIND_TEXT[l.kind] || '')}${l.role ? ` · ${esc(l.role)}` : ''}">${icon}${esc(l.name)}</span>`;
}
function addr(a, { full = false, inv = true, roleText = '' } = {}) {
  if (!a) return '<span class="muted">—</span>';
  const l = S && labelFor(a);
  const tag = l ? (l.kind === 'program' ? `<span class="tag ${l.kind}">${esc(l.name)}</span>` : svcBadge(l)) : '';
  return `<span class="addr">${tag}<a class="mono" href="${SOLSCAN.account(a)}" target="_blank" rel="noopener" title="${esc(a)}">${esc(full ? a : short(a, 5))}</a>`
    + `<button class="mini" data-copy="${esc(a)}" title="Copier l'adresse" aria-label="Copier">${ICON.copy}</button>`
    + (inv && a !== (S && S.target) ? `<button class="mini" data-inv="${esc(a)}" title="Lancer une investigation sur cette adresse" aria-label="Investiguer">${ICON.search}</button>` : '')
    + (roleText ? `<em class="role">${esc(roleText)}</em>` : '') + '</span>';
}
function sigLink(s, n = 6) {
  return `<span class="addr"><a class="mono" href="${SOLSCAN.tx(s)}" target="_blank" rel="noopener" title="Ouvrir sur Solscan">${esc(short(s, n))}</a><button class="mini" data-copy="${esc(s)}" title="Copier la signature" aria-label="Copier">${ICON.copy}</button></span>`;
}
const ICON = {
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  coin: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.5 9.5h4a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3h4"/></svg>',
  wallet: '<svg viewBox="0 0 24 24"><path d="M4 7a2 2 0 0 1 2-2h11v4"/><rect x="4" y="9" width="17" height="10" rx="2"/><path d="M16.5 14h.5"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v5c0 4.5 3 8.5 7 10 4-1.5 7-5.5 7-10V6z"/><path d="m9 12 2.2 2.2L15 10"/></svg>',
  help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.700M12 17h.01"/></svg>',
  crown: '<svg viewBox="0 0 24 24"><path d="m3 8 4.5 4L12 5l4.5 7L21 8l-2 10H5z"/></svg>',
  history: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.700L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="M12 3v5M12 16v5M3 12h5M16 12h5M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3"/></svg>',
  hammer: '<svg viewBox="0 0 24 24"><path d="m14 6 4 4M11 9 4 16l3 3 7-7M12 4l8 8 1.5-1.5-3-3 1-1-3-3-1 1-1.5-1.5z"/></svg>',
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.700-6 6-6s6 2.700 6 6M16 5.2a3.2 3.2 0 0 1 0 5.600M18 14.5c1.800.9 3 2.900 3 5.5"/></svg>',
  inbox: '<svg viewBox="0 0 24 24"><path d="M3 13 6 5h12l3 8v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13h5l1 3h6l1-3h5"/></svg>',
  bot: '<svg viewBox="0 0 24 24"><rect x="5" y="8" width="14" height="11" rx="2"/><path d="M12 4v4M9.5 13v1.5M14.5 13v1.5M2.5 13v3M21.5 13v3"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  exit: '<svg viewBox="0 0 24 24"><path d="M3 21h18M5 21V10M19 21V10M9 21V10M15 21V10M2 10l10-7 10 7z"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>',
  gauge: '<svg viewBox="0 0 24 24"><path d="M4 18a9 9 0 1 1 16 0"/><path d="m12 14 4-5"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 11l5 5 5-5M4 20h16"/></svg>',
  home: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/></svg>',
  swap: '<svg viewBox="0 0 24 24"><path d="M4 8h15l-4-4M20 16H5l4 4"/></svg>',
  link: '<svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="m8.2 10.900 7.600-3.800M8.2 13.100l7.600 3.800"/></svg>',
  route: '<svg viewBox="0 0 24 24"><circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/><path d="M7 19h8a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h8"/></svg>',
  file: '<svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 14l2 2 4-4"/></svg>',
  finger: '<svg viewBox="0 0 24 24"><path d="M7 19c1-2 1.5-4 1.5-7a3.5 3.5 0 0 1 7 0c0 3-.3 5-1 7M4.5 15c.5-1 .5-2 .5-3a7 7 0 0 1 14 0c0 1.5 0 3-.3 4.5M12 12c0 3-.5 6-1.5 8"/></svg>',
  flag: '<svg viewBox="0 0 24 24"><path d="M5 21V4M5 4h12l-2 4 2 4H5"/></svg>',
  funnel: '<svg viewBox="0 0 24 24"><path d="M3 5h18l-7 8v6l-4-2v-4z"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg>',
};
const ico = (n, cls = '') => (ICON[n] ? ICON[n].replace('<svg ', `<svg class="ic${cls ? ' ' + cls : ''}" aria-hidden="true" `) : '');
const TAB_ICO = { overview: 'home', transfers: 'swap', transactions: 'list', wallets: 'wallet', tokens: 'coin', connections: 'link', exchanges: 'exit', trace: 'route', evidence: 'file' };
// a small symbol in front of each heading and each step, chosen from its wording
const HEAD_ICO = [[/bref/i, 'flag'], [/empreinte|compar/i, 'finger'], [/exchange|sortie/i, 'exit'], [/transfert|flux/i, 'swap'], [/transaction/i, 'list'], [/token|lancement/i, 'coin'], [/wallet|adresse|holder|acheteur|créateur|financ/i, 'wallet'], [/connexion|connection|lien|relation|graphe/i, 'link'], [/trace|chaîne|traque/i, 'route'], [/preuve|evidence|constat/i, 'file'], [/alerte|attention|rug/i, 'alert'], [/fiche/i, 'coin']];
const STEP_ICO = [[/^Max/, 'bolt'], [/empreinte/i, 'finger'], [/financeur|financement/i, 'route'], [/traque/i, 'eye'], [/wallet|créateur|holder|acheteur/i, 'wallet'], [/token|création/i, 'coin'], [/transaction/i, 'list'], [/format|type/i, 'flag']];
const pickIco = (rules, text) => { for (const [re, n] of rules) if (re.test(text)) return n; return null; };
function decorate() {
  for (const h of $$('#panel h3, #panel h4, #panel .card .k')) { if (h.querySelector('.ic')) continue; const n = pickIco(HEAD_ICO, h.textContent); if (n) h.insertAdjacentHTML('afterbegin', ico(n)); }
  for (const h of $$('#panel .f-g > span')) { if (h.querySelector('.ic')) continue; h.insertAdjacentHTML('afterbegin', ico(pickIco(FILT_ICO, h.textContent) || 'funnel')); }
}
const FILT_ICO = [[/période/i, 'clock'], [/âge/i, 'history'], [/sol|actif/i, 'coin'], [/wallet/i, 'wallet'], [/preuve/i, 'file'], [/trading/i, 'swap']];
const CAT = {
  verified: ['Transaction vérifiée', 'v'], direct: ['Relation directe', 'd'], indirect: ['Relation indirecte', 'i'], shared: ['Financement commun', 's'],
  probable: ['Correspondance probable', 'p'], hypothesis: ['Hypothèse', 'h'], unknown: ['Information non concluante', 'u'],
};
const badge = (c) => `<span class="cat c-${CAT[c][1]}">${CAT[c][0]}</span>`;

function render() {
  if (!S) return;
  applyView();
  renderHead();
  const counts = {
    transfers: transferRows().length, transactions: S.txIndex.size, wallets: walletRows().length, tokens: S.related.size,
    connections: edges().filter((e) => isKey(e.from) || isKey(e.to)).length, exchanges: exchangeFlows().length, evidence: relations().length,
  };
  for (const [k, v] of Object.entries(counts)) { const el = $(`[data-n="${k}"]`); if (el) el.textContent = v ? v : ''; }
  const fn = TABS[S.tab];
  const scroll = $('#panel').scrollTop;
  $('#panel').innerHTML = fn ? fn() : '';
  decorate();
  $('#panel').scrollTop = scroll;
}

function renderHead() {
  $('#tabs').hidden = S.mode === 'compare';
  if (S.mode === 'compare') { $('#invHead').innerHTML = `<div class="ih-l"><div><h2>Comparaison de deux tokens</h2><p class="muted">${S.cmpQ.map((x) => addr(x, { inv: false })).join(' · ')}</p></div></div><div class="ih-r"><button class="btn ghost sm" data-rerun="1">Relancer</button></div>`; return; }
  const d = S.det;
  let title = esc(short(S.q, 8)), sub = '';
  if (S.token) { title = `${esc(nm(S.token.name || 'Token sans nom', 40))}${S.token.symbol ? ` <span class="muted">${esc(nm(S.token.symbol, 14))}</span>` : ''}`; sub = 'Token Solana'; }
  else if (d && d.type === 'exchange') { title = svcBadge(d.label, true); sub = `Exchange · ${esc(d.label.role)}`; }
  else if (d) sub = esc(typeLabel(d));
  { const dc = S.token ? devCluster() : null; if (dc && dc.level === 'high') title += ' <span class="rug-badge">Possible rug</span>'; }
  const watchable = S.target && S.mode !== 'signature';
  const watched = watchable && getWatch().some((w) => w.address === S.target);
  $('#invHead').innerHTML = `<div class="ih-l">${S.token && S.token.image ? `<img class="tok-img" src="${esc(S.token.image)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<div><h2>${title}</h2>
    <p class="muted">${sub}${S.target ? ` · ${addr(S.target, { full: true, inv: false })}` : ''}</p>${S.redirect ? `<p class="note">Compte de token ${esc(short(S.redirect.from))} : analyse de son propriétaire.</p>` : ''}</div></div>
    <div class="ih-r">${watchable ? `<button class="btn ghost sm" data-watch="${esc(S.target)}" ${watched ? 'disabled' : ''}>${watched ? 'Surveillé' : 'Surveiller'}</button>` : ''}
    <button class="btn ghost sm" data-rerun="1">Relancer</button></div>`;
}

// « Tout voir » or a single view, chosen next to the search box. A single view hides the other tabs.
const curView = () => ($('#view') ? $('#view').value : 'all');
function applyView() {
  const v = S && S.mode !== 'compare' ? curView() : 'all';
  for (const b of $$('#tabs [data-tab]')) b.hidden = v !== 'all' && b.dataset.tab !== v;
  if (S && v !== 'all' && S.tab !== v) { S.tab = v; for (const b of $$('#tabs [data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === v ? 'true' : 'false'); }
}
function setTab(t) {
  if (!S) return;
  if (curView() !== 'all' && t !== curView()) { $('#view').value = 'all'; store.set('view', 'all'); }
  S.tab = t;
  for (const b of $$('#tabs [data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === t ? 'true' : 'false');
  render();
}

function empty(msg) { return `<div class="empty">${msg}</div>`; }
function sectionHead(title, desc, csv) {
  return `<div class="sec-head"><div><h3>${title}</h3>${desc ? `<p class="muted">${desc}</p>` : ''}</div>${csv ? `<button class="btn ghost sm" data-csv="${csv}">Télécharger CSV</button>` : ''}</div>`;
}
function running() { return S && !S.finished; }

// ---------------- Overview
function overview() {
  if (S.mode === 'compare') return compareView();
  const d = S.det;
  if (!d) return empty('Détection en cours…');
  if (!d.valid || !d.supported) return `<div class="alert ${d.valid ? 'warn' : 'err'}"><b>${d.valid ? 'Réseau non pris en charge' : 'Adresse invalide'}</b><p>${esc(d.message)}</p></div>`;
  if (S.mode === 'signature') return txDetail(S.tx);
  const keyW = [...S.W.values()].filter((w) => w.analyzed);
  const creator = S.creation && S.creation.feePayer;
  const ex = new Set(exchangeFlows().map((f) => f.ex));
  const cards = [];
  if (S.mode === 'token') {
    cards.push(card('Token identifié', S.token ? `${esc(nm(S.token.name || '?', 22))} ${S.token.symbol ? `<span class="muted">${esc(nm(S.token.symbol, 10))}</span>` : ''}` : S.tokenErr ? '<span class="err-t">Erreur</span>' : '…', S.token ? `Supply ${fmt(S.token.supply)} · ${S.token.holderCount != null ? `${fmt(S.token.holderCount)} holders (${S.token.holderSource})` : 'nombre de holders inconnu'}` : esc(S.tokenErr || '')));
    cards.push(card('Créateur identifié', creator ? addr(creator) : S.creation && S.creation.status === 'notReached' ? '<span class="warn-t">Non atteint</span>' : running() ? '…' : '<span class="muted">Inconnu</span>',
      creator ? `Signataire de la création · ${fDate(S.creation.time)}${S.creation.launchpad ? ` · ${S.creation.launchpad}` : ''}` : S.creation && S.creation.status === 'notReached' ? (S.creation.limitedFrom ? `Token plus ancien que l'historique du fournisseur (depuis le ${fDate(S.creation.limitedFrom.time)})` : `${fmt(S.creation.scanned)} transactions remontées sans atteindre la création`) : ''));
  } else {
    const w = S.W.get(S.target);
    cards.push(card(S.mode === 'exchange' ? 'Exchange' : 'Wallet', w && w.info ? `${fmt(w.info.balance)} SOL` : '…', w && w.info ? `${w.info.holdingsCount} token${w.info.holdingsCount > 1 ? 's' : ''} détenu${w.info.holdingsCount > 1 ? 's' : ''}` : ''));
    const f = w && w.origin && w.origin.funder;
    const o = w && w.origin;
    cards.push(card(f && f.partial ? 'Plus ancien financement visible' : 'Premier financement', f ? addr(f.funder) : o && o.reached === false ? '<span class="warn-t">Non atteint</span>' : running() ? '…' : '<span class="muted">Inconnu</span>',
      f ? `${fundAmt(f)} · ${fDT(f.time)}${f.kind ? ` · ${esc(f.kind)}` : ''}${f.partial ? ' · historique limité' : ''}` : o && o.method === 'helius' ? esc(o.ff.empty ? 'Aucune transaction réussie' : 'Aucune entrée de SOL ou de token dans les premières transactions : historique incomplet pour cette question') : o && o.providerEdge ? `Historique du fournisseur limité (depuis le ${fDate(o.limitedFrom.time)})` : o && o.reached === false ? `Plus de ${fmt(o.scanned)} transactions : augmentez la profondeur` : o && o.reached ? 'Aucun envoi de SOL significatif (> 0,001) dans les premières transactions' : o && o.error ? esc(o.error) : ''));
  }
  cards.push(card('Wallets associés', String(walletRows().length), `${keyW.length} analysé${keyW.length > 1 ? 's' : ''} en détail`, 'wallets'));
  cards.push(card('Transactions analysées', fmt(S.txIndex.size), 'lues et décodées depuis la blockchain', 'transactions'));
  { const relA = [...S.related.values()].filter((r) => r.mint !== S.target); const strong = relA.filter((r) => relCounted(r.creator)).map((r) => tokenLink(r)).filter((l) => l && l.score >= 60).length;
    cards.push(card('Autres tokens liés', String(strong), `lien de 60 % ou plus par des transactions${relA.length > strong ? ` · ${relA.length - strong} autres trouvés, lien plus faible ou non compté` : ''}`, 'tokens')); }
  cards.push(card('Exchanges identifiés', ex.size ? [...ex].map(esc).join(', ') : '0', `${exchangeFlows().length} dépôt${exchangeFlows().length > 1 ? 's' : ''} ou retrait${exchangeFlows().length > 1 ? 's' : ''}`, 'exchanges'));

  const R = risks();
  const T = S.token;
  const st = window.__mfStatus;
  const lim = st && st.onlyPublic ? `<div class="alert warn lim-b"><b>Mode gratuit : historique limité</b><p>Le RPC public utilisé ne garde que les transactions depuis le ${st.historyFrom ? fDT(st.historyFrom) : 'dernier jour ou deux'}, et ne donne pas la liste des holders. Les résultats ci-dessous sont réels mais incomplets pour les adresses plus anciennes. L'administrateur du site peut lever cette limite avec une clé Helius gratuite.</p></div>` : '';
  return `${lim}${rugBanner()}${brief()}${maxBox()}${devBox()}<div class="cards">${cards.join('')}</div>
  <div class="two">
    <section class="box"><h3>Principaux constats</h3>${R.length ? `<ul class="risks">${R.map((r) => `<li class="r-${r.lvl}">${esc(r.text)}</li>`).join('')}</ul>` : `<p class="muted">${running() ? 'En attente des données…' : 'Aucun constat particulier dans les données analysées.'}</p>`}
      <p class="muted small">Faits tirés des transactions lues. Ce ne sont pas des accusations : un constat se vérifie avec les preuves (onglet Evidence).</p></section>
    ${T ? tokenBox(T) : walletBox()}
  </div>
  ${clusterBox()}
  ${launchBox()}
  ${coverage()}`;
}
function card(k, v, sub, tab) {
  return `<div class="card${tab ? ' link' : ''}"${tab ? ` data-tab="${tab}" role="button" tabindex="0"` : ''}><span class="k">${k}</span><b class="v">${v}</b>${sub ? `<span class="s">${sub}</span>` : ''}</div>`;
}
function tokenBox(T) {
  const c = S.creation;
  return `<section class="box"><h3>Fiche du token</h3><dl class="kv">
    <dt>Mint address</dt><dd>${addr(T.mint, { full: false, inv: false })} <a class="small" href="${SOLSCAN.token(T.mint)}" target="_blank" rel="noopener">Solscan</a></dd>
    <dt>Programme</dt><dd>${esc(T.program)} · ${T.decimals} décimales</dd>
    <dt>Date de création</dt><dd>${c && c.time ? fDT(c.time) : c && c.status === 'notReached' ? '<span class="warn-t">non atteinte</span>' : '—'}</dd>
    <dt>Initialisateur</dt><dd>${c && c.feePayer ? `${addr(c.feePayer)}<span class="muted small"> signataire et payeur des frais</span>` : '—'}</dd>
    <dt>Financement du créateur</dt><dd>${(() => { const w = c && c.feePayer && S.W.get(c.feePayer); const o = w && w.origin; const f = o && o.funder; if (f) return `${addr(f.funder)} <span class="muted small">${fundAmt(f)} · ${fDT(f.time)}${f.kind ? ` · ${esc(f.kind)}` : ''}${f.partial ? ' · historique limité' : ''}</span>`; if (o && o.method === 'helius') return '<span class="muted">non identifié dans les premières transactions</span>'; if (o && (o.providerEdge || o.reached === false)) return '<span class="warn-t">historique incomplet</span>'; return '—'; })()}</dd>
    <dt>Mint authority initiale</dt><dd>${c && c.status === 'found' ? (c.initialMintAuthority ? addr(c.initialMintAuthority) : 'aucune') : '—'}</dd>
    <dt>Mint authority actuelle</dt><dd>${T.mintAuthority ? addr(T.mintAuthority) : '<span class="ok-t">révoquée</span>'}</dd>
    <dt>Freeze authority</dt><dd>${T.freezeAuthority ? addr(T.freezeAuthority) : '<span class="ok-t">aucune</span>'}</dd>
    <dt>Holders</dt><dd>${T.holderCount != null ? `${fmt(T.holderCount)} <span class="muted small">source ${esc(T.holderSource)}</span>` : '<span class="muted">non disponible avec ce fournisseur</span>'}</dd>
    <dt>Métadonnées</dt><dd class="muted">${esc(T.metaSource || 'non trouvées')}</dd></dl>
    <details class="sub-d"><summary>Distribution : 20 plus gros comptes</summary>${T.holdersError ? `<p class="err-t">${esc(T.holdersError)}</p>` : holdersTable(T)}</details>

  </section>`;
}
function holdersTable(T) {
  return `<table class="tbl"><thead><tr><th>#</th><th>Propriétaire</th><th>Type</th><th class="r">Quantité</th><th class="r">Part</th></tr></thead><tbody>${T.holders.map((h, i) => `<tr><td>${i + 1}</td><td>${addr(h.owner)}</td><td class="muted">${h.ownerKind === 'programme' ? `programme${h.ownerProgram ? ` (${esc(String(h.ownerProgram).slice(0, 18))})` : ''}` : esc(h.ownerKind)}</td><td class="r">${fmt(h.amount)}</td><td class="r">${pct(h.share)}</td></tr>`).join('')}</tbody></table>
  <p class="muted small">« programme » = compte contrôlé par un programme (pool de liquidité, bonding curve…), pas un wallet personnel.</p>`;
}
function earlyTable() {
  return `<table class="tbl"><thead><tr><th>Wallet</th><th>Quand</th><th class="r">Reçu</th><th>Transaction</th></tr></thead><tbody>${S.early.map((e) => `<tr><td>${addr(e.owner)}${e.sameTxAsCreation ? '<em class="role">dans la transaction de création</em>' : ''}${isProgramish(e.owner) ? `<em class="role">${esc(kindText(e.owner))} — pas un acheteur</em>` : ''}</td><td>${fDT(e.time)}</td><td class="r">${fmt(e.amount)}</td><td>${sigLink(e.sig)}</td></tr>`).join('')}</tbody></table>
  <p class="muted small">Adresses dont le solde de ce token a augmenté dans les premières transactions. Les comptes de programme (bonding curve, pool) sont signalés : ce ne sont pas des acheteurs.</p>`;
}
function walletBox() {
  const w = S.W.get(S.target);
  if (!w || !w.info) return `<section class="box"><h3>Tokens détenus</h3><p class="muted">${w && w.infoErr ? esc(w.infoErr) : 'Chargement…'}</p></section>`;
  const H = w.info.holdings.slice(0, 15);
  return `<section class="box"><h3>Tokens détenus <span class="muted">${w.info.holdingsCount}</span></h3>${H.length ? `<table class="tbl"><tbody>${H.map((h) => `<tr><td><span title="${esc(h.name || '')}">${esc(nm(h.symbol || h.name || '', 22))}</span> ${addr(h.mint)}</td><td class="r">${fmt(h.amount)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Aucun token détenu.</p>'}
  ${w.origin && w.origin.reached ? `<p class="muted small">Première transaction : ${fDT(w.origin.oldest && w.origin.oldest.time)} · ${fmt(w.origin.scanned)} transactions au total.</p>` : ''}</section>`;
}
function coverage() {
  const items = [];
  const st = window.__mfStatus;
  if (st) items.push(`Sources : ${esc(st.providers.join(', '))}${st.onlyPublic ? ' (RPC public : historique limité, vitesse réduite)' : ''}. Métadonnées : ${st.helius ? 'Helius DAS, ' : ''}Jupiter.`);
  items.push(`Profondeur : ${esc(S.depth.name)}.`);
  if (st && st.historyFrom) items.push(`<b>Historique limité :</b> le fournisseur actuel ne garde que les transactions depuis le ${fDT(st.historyFrom)}. Tout ce qui est plus ancien est invisible ici. Une clé Helius (gratuite) lève cette limite.`);
  const viaHelius = [...S.W.values()].filter((w) => w.origin && w.origin.method === 'helius').length;
  if (viaHelius) items.push(`Premier financement lu dans l'historique chronologique Helius pour ${viaHelius} wallet${viaHelius > 1 ? 's' : ''}, quelle que soit leur taille (environ 10 crédits chacun, puis gardé en cache).`);
  for (const w of S.W.values()) if (w.analyzed) items.push(`${short(w.addr)} : ${w.scanned} transaction${w.scanned > 1 ? 's' : ''} lue${w.scanned > 1 ? 's' : ''}${w.histDone ? ' (historique complet)' : w.histLimited ? ' (tout l\'historique gardé par le fournisseur)' : ' (les plus récentes seulement)'}.`);
  return `<details class="box cov"><summary>Couverture et limites de cette analyse</summary><ul>${items.map((i) => `<li>${i}</li>`).join('')}
    <li>Les autres tokens créés ne sont cherchés que dans les transactions lues : un historique incomplet peut en manquer.</li>
    <li>Les libellés d'exchanges sont des libellés publics d'explorateurs ; la liste n'est pas exhaustive.</li></ul></details>`;
}

// ---------------- Transactions
function txMain(t, focus) {
  const ofToken = t.transfers.filter((x) => x.asset === focus);
  const mine = ofToken.length ? ofToken : t.transfers.filter((x) => (x.from === focus || x.to === focus) && !isDust(x));
  const pool = mine.length ? mine : t.transfers;
  return pool.slice().sort((a, b) => (b.asset === 'SOL') - (a.asset === 'SOL') || (b.amount || 0) - (a.amount || 0))[0] || null;
}
function transactions() {
  const focusList = [...S.lists.keys()].filter((k) => S.lists.get(k).items.length);
  if (!focusList.length) return empty(running() ? 'Récupération des transactions…' : 'Aucune transaction récupérée.');
  const focus = S.txFocus && S.lists.has(S.txFocus) ? S.txFocus : focusList[0];
  S.txFocus = focus;
  const L = S.lists.get(focus);
  const failed = L.items.filter((t) => !t.ok).length;
  const inP = L.items.filter((t) => inPeriod(t.time));
  const hidden = L.items.length - inP.length;
  const shown = (S.showFailed ? inP : inP.filter((t) => t.ok)).filter((t) => !F().min || Math.abs(t.focusSol || 0) >= F().min || (txMain(t, focus) && txMain(t, focus).asset === 'SOL' && txMain(t, focus).amount >= F().min));
  const rows = shown.map((t) => {
    const m = txMain(t, focus);
    const delta = t.focusSol ? `<span class="${t.focusSol > 0 ? 'pos' : 'neg'}">${t.focusSol > 0 ? '+' : ''}${fmt(t.focusSol)} SOL</span>`
      : t.trader && t.traderDelta ? `<span class="muted">${short(t.trader)} ${t.traderDelta > 0 ? '+' : ''}${fmt(t.traderDelta)}</span>` : '';
    return `<tr class="${t.ok ? '' : 'failed'}"><td>${fDate(t.time)}</td><td class="muted">${fTime(t.time)}</td><td><span class="ty">${esc(t.ok ? t.type : 'Échouée')}</span></td>
      <td>${m ? addr(m.from) : '—'}</td><td>${m ? addr(m.to) : '—'}</td><td class="r">${m ? fmt(m.amount) : '—'}${delta ? `<div class="small">${delta}</div>` : ''}</td><td>${m ? esc(tokName(m.asset)) : '—'}</td>
      <td class="r muted">${fmt(t.fee)}</td><td>${sigLink(t.signature)}${t.transfers.length > 1 ? `<button class="link small" data-txd="${t.signature}">+${t.transfers.length - 1}</button>` : ''}</td></tr>`;
  }).join('');
  const sel = focusList.length > 1 ? `<label class="small">Historique de <select id="txFocus">${focusList.map((k) => `<option value="${k}" ${k === focus ? 'selected' : ''}>${esc(k === S.target ? `${short(k)} (analysée)` : short(k))}</option>`).join('')}</select></label>` : '';
  return `${filtersBar('transactions')}${hidden ? `<p class="muted small f-note">${hidden} transaction${hidden > 1 ? 's' : ''} plus ancienne${hidden > 1 ? 's' : ''} que ${periodText()} masquée${hidden > 1 ? 's' : ''}.</p>` : ''}${sectionHead('Transactions', 'Chaque ligne est une transaction lue sur Solana. Le montant affiché est le mouvement principal ; « +n » montre les autres.', 'transactions')}
  <div class="toolbar">${sel}<span class="muted small">${L.items.length} transaction${L.items.length > 1 ? 's' : ''}${L.done ? ' · historique complet' : ''}${failed ? ` · <label><input type="checkbox" id="showFailed" ${S.showFailed ? 'checked' : ''}> afficher les ${failed} échouée${failed > 1 ? 's' : ''}</label>` : ''}</span></div>
  <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Heure</th><th>Type</th><th>Source</th><th>Destination</th><th class="r">Montant</th><th>Actif</th><th class="r">Frais</th><th>Signature</th></tr></thead><tbody>${rows}</tbody></table></div>
  ${!L.done && L.cursor ? `<div class="more"><button class="btn ghost" data-more="${focus}" ${S.busyMore ? 'disabled' : ''}>${S.busyMore ? 'Chargement…' : 'Charger 50 transactions plus anciennes'}</button></div>` : ''}
  <div id="txd"></div>`;
}
function txDetail(t) {
  if (!t) return empty(running() ? 'Lecture de la transaction…' : 'Transaction introuvable.');
  return `<section class="box"><div class="sec-head"><h3>Transaction ${t.ok ? '<span class="ok-t">réussie</span>' : '<span class="err-t">échouée</span>'}</h3><a class="btn ghost sm" href="${SOLSCAN.tx(t.signature)}" target="_blank" rel="noopener">Ouvrir sur Solscan</a></div>
  <dl class="kv"><dt>Signature</dt><dd>${sigLink(t.signature, 12)}</dd><dt>Date</dt><dd>${fDT(t.time)}</dd><dt>Slot</dt><dd class="mono">${esc(t.slot)}</dd><dt>Payeur des frais</dt><dd>${addr(t.feePayer)}</dd>
  <dt>Signataires</dt><dd>${t.signers.map((s) => addr(s)).join(' ')}</dd><dt>Frais</dt><dd>${fmt(t.fee)} SOL</dd><dt>Programmes</dt><dd>${t.programs.map((p) => esc(p.name)).join(', ') || '—'}${t.unknownPrograms.length ? ` <span class="muted">+ ${t.unknownPrograms.length} non identifié${t.unknownPrograms.length > 1 ? 's' : ''}</span>` : ''}</dd></dl>
  ${t.createdMints.length ? `<p class="note">Cette transaction initialise ${t.createdMints.length} token${t.createdMints.length > 1 ? 's' : ''} : ${t.createdMints.map((c) => addr(c.mint)).join(' ')}</p>` : ''}
  <h4>Mouvements (${t.transfers.length})</h4>${transfersTable(t.transfers)}
  ${Object.keys(t.tokenChanges || {}).length ? `<h4>Variations de soldes de tokens</h4><table class="tbl"><tbody>${Object.entries(t.tokenChanges).flatMap(([o, ch]) => Object.entries(ch).map(([m, d]) => `<tr><td>${addr(o)}</td><td>${esc(tokName(m))}</td><td class="r ${d > 0 ? 'pos' : 'neg'}">${d > 0 ? '+' : ''}${fmt(d)}</td></tr>`)).join('')}</tbody></table>` : ''}</section>`;
}
function transfersTable(T) {
  if (!T.length) return '<p class="muted">Aucun transfert de SOL ou de token lisible.</p>';
  return `<table class="tbl"><thead><tr><th>Type</th><th>De</th><th>Vers</th><th class="r">Montant</th><th>Actif</th></tr></thead><tbody>${T.map((x) => `<tr><td class="muted">${x.kind === 'mint' ? 'Création d\'unités' : x.kind === 'burn' ? 'Destruction' : x.inner ? 'Transfert (interne)' : 'Transfert'}</td><td>${addr(x.from)}</td><td>${addr(x.to)}</td><td class="r">${fmt(x.amount)}</td><td>${esc(tokName(x.asset))}${x.wrapped ? ' <span class="muted small">(wSOL)</span>' : ''}</td></tr>`).join('')}</tbody></table>`;
}

// ---------------- Wallets
function walletRows() {
  if (!S) return [];
  const rows = new Map();
  const add = (a, r, ev) => { if (!a || a === S.target) return; const x = rows.get(a) || { addr: a, roles: new Set(), sigs: [], in: 0, out: 0 }; if (r) x.roles.add(r); if (ev) x.sigs.push(...ev); rows.set(a, x); };
  for (const w of S.W.values()) for (const r of w.roles) add(w.addr, r);
  const CC = S.mode === 'token' ? (S.creation && S.creation.feePayer) : S.target;
  if (CC && S.mode !== 'signature') for (const c of counterparties(CC)) {
    const x = rows.get(c.addr) || { addr: c.addr, roles: new Set(), sigs: [], in: 0, out: 0 };
    x.in = c.in; x.out = c.out; x.sigs.push(...c.sigs);
    const who = CC === S.target ? 'l\'adresse' : 'le créateur';
    if (c.in > 0) x.roles.add(`A envoyé des fonds ${CC === S.target ? 'à l\'adresse' : 'au créateur'}`);
    if (c.out > 0) x.roles.add(`A reçu des fonds ${CC === S.target ? 'de l\'adresse' : 'du créateur'}`);
    if (!c.in && !c.out) x.roles.add('Échange de tokens direct');
    rows.set(c.addr, x);
  }
  for (const f of fanouts()) for (const x of f.to) add(x.addr, `Reçu ${fmt(f.amount)} SOL comme ${f.to.length - 1} autres`, [x.sig]);
  for (const r of relations()) if (r.cat === 'indirect') add(r.b, 'Relation indirecte', r.sigs);
  for (const r of relations()) if (r.cat === 'shared') for (const w of r.b.split(',')) add(w, 'Financement commun');
  return [...rows.values()].filter((x) => labelKind(x.addr) !== 'program' && !isProgramish(x.addr));
}
const ROLE_HELP = {
  'Financeur initial': 'A envoyé le tout premier SOL reçu par un wallet analysé.',
  'Créateur (signataire de la création)': 'A signé et payé la transaction qui a créé le token.',
  'Premier acheteur': 'A reçu ce token dans les toutes premières transactions.',
  'Top holder': 'Fait partie des 20 plus gros détenteurs actuels.',
  'Relation indirecte': 'A reçu des fonds d\'une adresse elle-même connectée à l\'adresse analysée.',
  'Financement commun': 'A reçu son premier SOL de la même source qu\'un autre wallet analysé.',
};
function wallets() {
  const allRows = walletRows();
  const rows = allRows.filter((r) => ageOK(r.addr) && (!F().wmin || r.in + r.out >= F().wmin));
  if (allRows.length && !rows.length) return `${filtersBar('wallets')}${empty(`Aucun des ${allRows.length} wallets ne correspond aux filtres.`)}`;
  if (!rows.length) return empty(running() ? 'Recherche des wallets associés…' : 'Aucun wallet associé trouvé dans les transactions analysées.');
  rows.sort((a, b) => ((ageState(b.addr) === 'fresh') - (ageState(a.addr) === 'fresh')) || (isKey(b.addr) - isKey(a.addr)) || (b.in + b.out) - (a.in + a.out) || b.roles.size - a.roles.size);
  return `${filtersBar('wallets')}${rows.length < allRows.length ? `<p class="muted small f-note">${rows.length} wallets affichés sur ${allRows.length}.</p>` : ''}${sectionHead('Wallets', 'Adresses découvertes et la raison de leur présence. Un lien financier ne signifie pas que deux wallets appartiennent à la même personne.', 'wallets')}
  <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Adresse</th><th>Pourquoi elle apparaît</th><th>Première transaction</th><th class="r">${S.mode === 'token' ? 'Reçu du créateur' : 'Reçu de l\'adresse'}</th><th class="r">${S.mode === 'token' ? 'Envoyé au créateur' : 'Envoyé à l\'adresse'}</th><th class="r">Preuves</th><th>Analyse</th></tr></thead><tbody>${rows.slice(0, 300).map((r) => {
    const w = S.W.get(r.addr);
    return `<tr><td>${addr(r.addr)}</td><td>${[...r.roles].map((x) => `<span class="pill" title="${esc(ROLE_HELP[x] || '')}">${esc(x)}</span>`).join(' ')}</td><td class="small">${(() => { const b = birthOf(r.addr), s = ageState(r.addr); return b && b.exact ? `${fDate(b.time)}${r.addr === mainWallet() ? '' : s === 'fresh' ? ' <span class="pill age-f">moins de 7 j</span>' : ' <span class="pill age-o">plus de 7 j</span>'}` : s === 'old' ? `avant le ${fDate(b.before)} <span class="pill age-o">plus de 7 j</span>` : '<span class="muted">non vérifié</span>'; })()}</td><td class="r">${r.out ? `${fmt(r.out)} SOL` : '—'}</td><td class="r">${r.in ? `${fmt(r.in)} SOL` : '—'}</td>
    <td class="r">${r.sigs.length ? `${new Set(r.sigs).size} tx` : '—'}</td><td>${w && w.analyzed ? `<span class="ok-t small">analysé · ${w.scanned} tx</span>` : `<button class="link small" data-expand="${r.addr}">Analyser ce wallet</button>`}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

// ---------------- Related tokens
// ---------------- link strength between the analyzed creator and every other wallet
// Each kind of on-chain link has a fixed weight; the strength of a chain of links is the product of its
// weights. It is an estimate built from explicit rules, shown with its evidence — not a certainty.
const LW = { first: 0.88, solStrong: 0.75, sol: 0.65 };
function links() { return memo('lnk', links_); }
function links_() {
  const main = S.mode === 'token' ? (S.creation && S.creation.feePayer) || null : S.mode === 'wallet' ? S.target : null;
  const by = new Map();
  if (!main) return { main, by, hubs: new Set() };
  const okNode = (a) => a === main || (!labelKind(a) && !isProgramish(a) && ((S.kinds[a] && S.kinds[a].kind === 'wallet') || (S.W.get(a) && S.W.get(a).analyzed)));
  const E = [];
  for (const w of S.W.values()) { const f = w.origin && w.origin.funder; if (f && !f.partial) E.push({ x: f.funder, y: w.addr, w: LW.first, why: `premier financement de ${short(w.addr)} par ${short(f.funder)} (${fundAmt(f)}, ${fDate(f.time)})`, sig: f.sig, kind: 'first' }); }
  const pairs = new Map();
  for (const e of edges()) {
    const k = e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    const p = pairs.get(k) || { x: e.from, y: e.to, sol: 0, n: 0, dirs: new Set(), sig: null, tok: null };
    if (e.count > 0 && e.sol / e.count >= 0.2) { p.sol += e.sol; p.n += e.count; p.dirs.add(e.from); p.sig = p.sig || e.sigs[0]; }
    if (Object.keys(e.tokens).length) p.tok = p.tok || e.sigs[0];
    pairs.set(k, p);
  }
  const out = new Map();
  for (const p of pairs.values()) {
    if (p.n) {
      for (const d of p.dirs) { const o = d === p.x ? p.y : p.x; if (!out.has(d)) out.set(d, new Set()); out.get(d).add(o); }
      E.push({ x: p.x, y: p.y, w: p.dirs.size === 2 || p.n >= 3 ? LW.solStrong : LW.sol, why: `${p.n} transfert${p.n > 1 ? 's' : ''} de SOL entre ${short(p.x)} et ${short(p.y)} (${fmt(p.sol)} SOL${p.dirs.size === 2 ? ', dans les deux sens' : ''})`, sig: p.sig, kind: 'sol' });
    }
  }
  // a source that funds many wallets (service, desk, unlabelled exchange) links them only weakly
  const hubs = new Set([...out.entries()].filter(([a, set]) => a !== main && set.size > 50).map(([a]) => a));
  const adj = new Map();
  for (const e of E) {
    if (!okNode(e.x) || !okNode(e.y)) continue;
    const w = hubs.has(e.x) || hubs.has(e.y) ? e.w * 0.5 : e.w;
    for (const [p, q] of [[e.x, e.y], [e.y, e.x]]) { if (!adj.has(p)) adj.set(p, []); adj.get(p).push({ to: q, w, e }); }
  }
  by.set(main, { p: 1, path: [] });
  const done = new Set();
  for (;;) {
    let cur = null, best = 0;
    for (const [a, v] of by) if (!done.has(a) && v.p > best) { best = v.p; cur = a; }
    if (!cur || best < 0.1) break;
    done.add(cur);
    for (const { to, w, e } of adj.get(cur) || []) {
      const p = best * w;
      if (!by.has(to) || by.get(to).p < p) by.set(to, { p, path: [...by.get(cur).path, e] });
    }
  }
  return { main, by, hubs };
}
const LVL = (n) => (n >= 80 ? ['Très probable', 'l4'] : n >= 60 ? ['Probable', 'l3'] : n >= 40 ? ['Possible', 'l2'] : ['Faible', 'l1']);
// Link between one related token and the analyzed creator: wallet link, plus what the creator did with that token.
function tokenLink(r) {
  const L = links();
  if (!L.main) return null;
  if (r.creator === L.main) return { score: 100, same: true, reasons: [{ text: `créé par le même wallet (${short(L.main)})`, sig: r.sig }] };
  const l = L.by.get(r.creator);
  if (!l) return { score: null, reasons: [] };
  let score = l.p * 100;
  const reasons = l.path.map((e) => ({ text: e.why + (L.hubs.has(e.x) || L.hubs.has(e.y) ? ' — source qui finance de nombreux wallets : lien affaibli' : ''), sig: e.sig }));
  return { score: Math.min(97, Math.round(score)), hops: l.path.length, reasons };
}

// Why the wallet that created a related token appears in this investigation.
function linkWhy(a) {
  const main = S.mode === 'token' ? (S.creation && S.creation.feePayer) : S.target;
  if (a === main) return `<span class="pill">${S.mode === 'token' ? 'Même créateur' : 'Adresse analysée'}</span>`;
  const d = S.mode === 'token' ? devCluster() : null;
  const m = d && d.members.find((x) => x.addr === a);
  const roles = m ? m.why : [...(S.W.get(a) ? S.W.get(a).roles : [])];
  return `${addr(a)}<div>${roles.slice(0, 2).map((w) => `<span class="pill">${esc(w)}</span>`).join(' ') || '<span class="muted small">contrepartie analysée</span>'}</div>`;
}
function relatedTokens() {
  const L = links();
  const all = [...S.related.values()].filter((r) => r.mint !== S.target);
  const onlyFresh = hasHelius() && !S.relAll;
  const up = upstream();
  const outP = all.filter((r) => !inPeriod(r.time)).length;
  const R = all.filter((r) => inPeriod(r.time) && ageOK(r.creator)).filter((r) => !onlyFresh || relCounted(r.creator)).map((r) => ({ ...r, link: tokenLink(r) })).sort((a, b) => ((b.link && b.link.score) || 0) - ((a.link && a.link.score) || 0) || (b.time || 0) - (a.time || 0));
  const scanned = [...S.W.values()].filter((w) => w.analyzed);
  const intro = `Tokens initialisés par les ${scanned.length} wallets explorés autour de ${L.main ? short(L.main) : 'l\'adresse'} : sa chaîne de financement, les wallets qu'il a financés, ceux financés par les mêmes sources et ceux liés par un transfert direct de tokens.${window.__mfStatus && window.__mfStatus.historyFrom ? ` Fournisseur limité aux transactions depuis le ${fDT(window.__mfStatus.historyFrom)}.` : ''}`;
  const ageSel = hasHelius() ? `<label class="small">Wallets <select id="relAll"><option value="0" ${S.relAll ? '' : 'selected'}>créateur, ses financeurs en amont et wallets de moins de 7 jours</option><option value="1" ${S.relAll ? 'selected' : ''}>tous, y compris plus anciens (${all.length} tokens)</option></select></label>` : '';
  const pNote = outP ? `<p class="muted small f-note">${outP} token${outP > 1 ? 's' : ''} créé${outP > 1 ? 's' : ''} avant ${periodText()} masqué${outP > 1 ? 's' : ''} : choisissez « Tout » pour les voir.</p>` : '';
  if (!R.length) return `${filtersBar('tokens')}${pNote}${sectionHead('Related Tokens', intro)}${all.length ? `<div class="lk-sum">${ageSel}</div>` : ''}${empty(running() ? 'Recherche des autres tokens créés…' : all.length ? `Aucun autre token créé par le créateur, par un wallet de sa chaîne de financement ou par un wallet lié de moins de 7 jours. ${all.length} token${all.length > 1 ? 's ont été créés' : ' a été créé'} par d'autres wallets liés plus anciens, non affichés par défaut.` : 'Aucun autre token créé dans les transactions analysées. Passez en profondeur « Approfondie » pour élargir la recherche.')}`;
  const min = S.relMin == null ? 60 : S.relMin;
  const shown = R.filter((r) => ((r.link && r.link.score) || 0) >= min);
  const count = (lo, hi) => R.filter((r) => { const x = (r.link && r.link.score) || 0; return x >= lo && x < hi; }).length;
  const bar = (l) => { if (!l || l.score == null) return '<span class="muted small">lien non établi</span>'; const [name, c] = LVL(l.score); return `<span class="lk ${c}"><b>${l.score} %</b><i><u style="width:${l.score}%"></u></i><em>${l.same ? 'Même wallet' : name}</em></span>`; };
  return `${filtersBar('tokens')}${pNote}${sectionHead('Related Tokens', intro, 'tokens')}
  <div class="lk-sum"><span><b>${count(80, 101)}</b> très probables</span><span><b>${count(60, 80)}</b> probables</span><span><b>${count(40, 60)}</b> possibles</span><span><b>${count(0, 40)}</b> faibles ou non établis</span>
    ${ageSel}<label class="small">Afficher à partir de <select id="relMin">${[[0, 'tous'], [40, '40 %'], [60, '60 %'], [80, '80 %']].map(([v, t]) => `<option value="${v}" ${v === min ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
  <p class="muted small lk-note">Le lien repose uniquement sur des transactions remontées depuis ${L.main ? short(L.main) : 'l\'adresse analysée'}, jamais sur la détention ou le partage d'un token : premier financement 88 %, transferts de SOL répétés ou dans les deux sens 75 %, transfert de SOL simple 65 % ; les maillons d'une chaîne se multiplient, et une source qui finance plus de 50 wallets compte moitié moins. Par défaut seuls les liens de 60 % ou plus sont affichés. C'est une estimation à partir de règles fixes, pas une certitude : chaque maillon cite sa transaction.</p>
  <div class="tbl-wrap"><table class="tbl rel"><thead><tr><th>Token</th><th>Lien avec le créateur</th><th>Pourquoi</th><th>Créé le</th><th>Créé par</th><th>Aujourd'hui</th><th></th></tr></thead><tbody>${shown.slice(0, 400).map((r) => {
    const m = S.meta[r.mint] || {};
    const rs = (r.link && r.link.reasons) || [];
    return `<tr><td><b title="${esc(m.name || '')}">${m.name ? esc(nm(m.name)) : '<span class="muted">Nom inconnu</span>'}</b> <span class="muted">${esc(nm(m.symbol || '', 12))}</span><div>${addr(r.mint, { inv: false })}</div>${S.token && m.name && S.token.name && m.name.trim().toLowerCase() === S.token.name.trim().toLowerCase() ? '<div><span class="pill age-f" title="Ce n\'est pas le token analysé : l\'adresse du token est différente.">même nom, autre token</span></div>' : ''}</td>
    <td>${bar(r.link)}</td><td class="why">${rs.length ? `<ol>${rs.map((x) => `<li>${esc(x.text)} ${x.sig ? sigLink(x.sig, 4) : ''}</li>`).join('')}</ol>` : '<span class="muted small">wallet exploré, sans lien direct mesuré avec le créateur</span>'}</td>
    <td>${fDT(r.time)}<div>${sigLink(r.sig, 4)}</div></td><td>${addr(r.creator)}<div>${up.has(r.creator) ? '<span class="pill" title="Ce wallet est dans la chaîne de financement du créateur.">en amont du créateur</span>' : agePill(r.creator)}</div></td><td class="small">${m.liquidity != null ? `<span class="${m.liquidity < 1000 ? 'neg' : ''}">liquidité ${usd(m.liquidity)}</span><div class="muted">cap. ${usd(m.mcap)}</div>` : '<span class="muted">inconnu de Jupiter</span>'}<div class="muted">${esc(r.launchpad || '')}</div></td>
    <td><button class="btn ghost sm" data-inv="${r.mint}">Investiguer</button></td></tr>`;
  }).join('')}</tbody></table></div>${shown.length > 400 ? `<p class="muted small">400 premiers affichés sur ${shown.length} : le CSV contient tout.</p>` : ''}`;
}

// ---------------- Connections
function connections() {
  const E = edgesInPeriod().filter((e) => (isKey(e.from) || isKey(e.to)) && (!F().min || e.sol >= F().min) && (ageOK(e.from) || ageOK(e.to))).sort((a, b) => b.sol - a.sol || b.count - a.count);
  if (!E.length) return filtersBar('connections') + empty(running() ? 'Construction des connexions…' : 'Aucune connexion directe dans les transactions analysées.');
  return `${filtersBar('connections')}${sectionHead('Connections', 'Transferts directs entre les wallets analysés et leurs contreparties, regroupés par sens. Chaque ligne renvoie aux transactions qui la prouvent.', 'connections')}
  ${graphSvg(E.slice(0, 40))}
  <div class="tbl-wrap"><table class="tbl"><thead><tr><th>De</th><th>Vers</th><th class="r">SOL</th><th>Tokens</th><th class="r">Transactions</th><th>Période</th><th>Preuve</th></tr></thead><tbody>${E.slice(0, 400).map((e) => `<tr><td>${addr(e.from)}</td><td>${addr(e.to)}</td><td class="r">${e.sol ? fmt(e.sol) : '—'}</td><td>${Object.entries(e.tokens).slice(0, 3).map(([m, v]) => `${fmt(v)} ${esc(tokName(m))}`).join('<br>') || '—'}</td><td class="r">${e.count}</td><td class="small">${e.first !== Infinity ? `${fDate(e.first)}${e.last !== e.first ? ` → ${fDate(e.last)}` : ''}` : '—'}</td><td>${sigLink(e.sigs[0])}${e.sigs.length > 1 ? ` <span class="muted small">+${e.sigs.length - 1}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
}
function graphSvg(E) {
  const center = S.mode === 'token' && S.creation && S.creation.feePayer ? S.creation.feePayer : S.target;
  const nodes = new Map(); nodes.set(center, { a: center });
  for (const e of E) { nodes.set(e.from, nodes.get(e.from) || { a: e.from }); nodes.set(e.to, nodes.get(e.to) || { a: e.to }); }
  const list = [...nodes.values()].slice(0, 30);
  const W = 860, H = 420, cx = W / 2, cy = H / 2;
  const others = list.filter((n) => n.a !== center);
  const ring1 = others.filter((n) => E.some((e) => (e.from === center && e.to === n.a) || (e.to === center && e.from === n.a)));
  const ring2 = others.filter((n) => !ring1.includes(n));
  const place = (arr, r) => arr.forEach((n, i) => { const ang = (i / arr.length) * Math.PI * 2 - Math.PI / 2; n.x = cx + Math.cos(ang) * r * 1.9; n.y = cy + Math.sin(ang) * r; });
  nodes.get(center).x = cx; nodes.get(center).y = cy;
  place(ring1, 120); place(ring2, 185);
  const pos = (a) => nodes.get(a);
  const maxSol = Math.max(1, ...E.map((e) => e.sol));
  const lines = E.filter((e) => pos(e.from) && pos(e.to) && pos(e.from).x != null && pos(e.to).x != null).map((e) => {
    const a = pos(e.from), b = pos(e.to);
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke-width="${1 + 3 * Math.sqrt(e.sol / maxSol)}" marker-end="url(#arr)"><title>${esc(short(e.from))} → ${esc(short(e.to))} · ${fmt(e.sol)} SOL · ${e.count} tx</title></line>`;
  }).join('');
  const circles = list.filter((n) => n.x != null).map((n) => {
    const l = labelFor(n.a); const k = n.a === center ? 'c' : l && l.kind === 'exchange' ? 'x' : isKey(n.a) ? 'k' : isProgramish(n.a) ? 'p' : '';
    return `<g class="n ${k}" data-inv="${n.a}" role="button" tabindex="0"><circle cx="${n.x}" cy="${n.y}" r="${n.a === center ? 11 : 7}"><title>${esc(n.a)}</title></circle><text x="${n.x}" y="${n.y + (n.a === center ? 26 : 19)}">${esc(l ? l.name : short(n.a, 3))}</text></g>`;
  }).join('');
  return `<figure class="graph"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Graphe des transferts directs"><defs><marker id="arr" viewBox="0 0 10 10" refX="16" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 10 5 0 10z"/></marker></defs><g class="ls">${lines}</g>${circles}</svg>
  <figcaption class="muted small">Centre : ${esc(short(center))}. Orange : adresse principale · blanc : wallets analysés · gris : contreparties · bleu-gris : exchanges. Épaisseur = SOL transférés. Cliquez un point pour l'investiguer.</figcaption></figure>`;
}

// ---------------- Exchanges
function exchanges() {
  const F = exchangeFlows().filter((x) => inPeriod(x.time) && (x.asset !== 'SOL' || x.amount >= F().min));
  const M = exchangeMatches();
  const intro = 'Dépôts et retraits entre les wallets analysés et des adresses d\'exchanges connues. Une fois les fonds sur un exchange, la blockchain ne permet plus de savoir à quel client ils appartiennent.';
  if (!F.length) return `${filtersBar('exchanges')}${sectionHead('Exchanges', intro)}${empty(running() ? 'Recherche des flux vers les exchanges…' : 'Aucun dépôt ni retrait vers un exchange connu dans les transactions analysées.')}`;
  return `${filtersBar('exchanges')}${sectionHead('Exchanges', intro, 'exchanges')}
  <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Sens</th><th>Exchange</th><th>Source</th><th>Destination</th><th class="r">Montant</th><th>Actif</th><th>Date</th><th>Preuve</th></tr></thead><tbody>${F.map((f) => `<tr><td><span class="pill ${f.dir === 'Dépôt' ? 'dep' : 'wd'}">${f.dir}</span></td><td>${esc(f.ex)}</td><td>${addr(f.from)}</td><td>${addr(f.to)}</td><td class="r">${fmt(f.amount)}</td><td>${esc(tokName(f.asset))}</td><td>${fDT(f.time)}</td><td>${sigLink(f.sig)}</td></tr>`).join('')}</tbody></table></div>
  <section class="box"><h3>Points de rupture de traçabilité</h3><ul class="risks">${[...new Set(F.filter((f) => f.dir === 'Dépôt').map((f) => f.ex))].map((e) => `<li class="r-info">Fonds déposés sur ${esc(e)} : leur suite n'est pas visible on-chain (registres internes de l'exchange, non publics).</li>`).join('') || '<li class="r-info">Aucun dépôt : pas de rupture liée à un exchange.</li>'}</ul></section>
  <section class="box"><h3>Correspondances temporelles et de montant ${M.length ? `<span class="muted">${M.length}</span>` : ''}</h3>
  <p class="muted small">Recherche d'un retrait du même exchange vers un autre wallet analysé, dans les 48 h suivant un dépôt, à 2 % près. Ces correspondances sont des hypothèses : des montants et des horaires proches ne prouvent pas que ce sont les mêmes fonds.</p>
  ${M.length ? `<table class="tbl"><thead><tr><th>Dépôt</th><th>Retrait</th><th>Écart</th><th>Preuves</th></tr></thead><tbody>${M.map((m) => `<tr><td>${addr(m.dep.from)} ${fmt(m.dep.amount)} SOL · ${fDT(m.dep.time)}</td><td>${addr(m.wd.to)} ${fmt(m.wd.amount)} SOL · ${fDT(m.wd.time)}</td><td>${(m.diff * 100).toFixed(2)} % · ${esc(m.gap)}</td><td>${sigLink(m.dep.sig)} ${sigLink(m.wd.sig)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Aucune correspondance parmi les wallets analysés.</p>'}</section>`;
}

// ---------------- Deep trace
function trace() {
  const T = S.trace;
  const start = S.mode === 'token' ? (S.creation && S.creation.feePayer) || null : S.target;
  if (S.mode === 'signature' || S.mode === 'program') return empty('Le Deep Trace part d\'un wallet. Ouvrez un wallet de cette transaction avec le bouton loupe pour le tracer.');
  if (!start) return empty(running() ? 'En attente du créateur du token…' : 'Créateur du token non identifié : impossible de démarrer un traçage. Collez directement une adresse de wallet.');
  const busy = T.busy ? 'disabled' : '';
  return `${sectionHead('Deep Trace', `Reconstitue des chemins de fonds, transaction par transaction, à partir de ${short(start)}. Chaque saut est une transaction vérifiable ; le traçage s'arrête aux exchanges, aux bridges et aux programmes.`)}
  <div class="trace-tools">
    <div class="tool"><h4>Remonter l'origine des fonds</h4><p class="muted small">Premier financeur, puis le financeur de ce financeur, etc.</p>
      <div class="row"><label class="small">Profondeur <select id="tfDepth">${[2, 3, 4, 5, 6].map((n) => `<option ${n === 4 ? 'selected' : ''}>${n}</option>`).join('')}</select></label><button class="btn primary sm" data-trace="funding" data-from="${start}" ${busy}>Remonter</button></div></div>
    <div class="tool"><h4>Suivre les sorties</h4><p class="muted small">Plus gros envois de SOL, puis où ces fonds sont repartis.</p>
      <div class="row"><label class="small">Sauts <select id="toDepth">${[1, 2, 3].map((n) => `<option ${n === 2 ? 'selected' : ''}>${n}</option>`).join('')}</select></label><label class="small">Branches <select id="toFan">${[1, 2, 3].map((n) => `<option ${n === 2 ? 'selected' : ''}>${n}</option>`).join('')}</select></label><button class="btn primary sm" data-trace="out" data-from="${start}" ${busy}>Suivre</button></div></div>
    <div class="tool"><h4>Chemin vers une autre adresse</h4><p class="muted small">Cherche un chemin de transferts dans les données déjà récupérées.</p>
      <div class="row"><input id="tpTo" class="inp mono" placeholder="Adresse de destination" spellcheck="false"><button class="btn primary sm" data-trace="path" data-from="${start}" ${busy}>Chercher</button></div></div>
  </div>
  ${T.funding ? traceFunding(T.funding) : ''}${T.out ? traceOut(T.out) : ''}${T.path ? tracePath(T.path) : ''}`;
}
function hopRow(h) {
  return `<li><div class="hop-a">${addr(h.addr)}</div>${h.via ? `<div class="hop-e"><span>${fmt(h.amount)} SOL</span><span class="muted">${fDT(h.time)}</span>${sigLink(h.sig, 5)}</div>` : ''}</li>`;
}
function traceFunding(F) {
  return `<section class="box"><h3>Origine des fonds ${F.busy ? '<i class="spin"></i>' : ''}</h3><ol class="chain up">${F.hops.map((h) => `<li><div class="hop-a">${addr(h.addr)}</div>${h.funder ? `<div class="hop-e">a été financé par ↓ · <span>${fundAmt(h.funder)}</span> <span class="muted">${fDT(h.funder.time)}</span> ${sigLink(h.funder.sig, 5)}</div>` : ''}</li>`).join('')}</ol>
  ${F.stop ? `<p class="stop">${esc(F.stop)}</p>` : ''}${F.note ? `<p class="muted small">${esc(F.note)}</p>` : ''}</section>`;
}
function traceOut(O) {
  const node = (n) => `<li>${n.edge ? `<div class="hop-e">${fmt(n.edge.amount)} SOL · <span class="muted">${fDT(n.edge.time)}</span> ${sigLink(n.edge.sig, 5)}</div>` : ''}<div class="hop-a">${addr(n.addr)}${n.stop ? `<em class="stop-i">${esc(n.stop)}</em>` : ''}</div>${n.kids && n.kids.length ? `<ul>${n.kids.map(node).join('')}</ul>` : ''}</li>`;
  return `<section class="box"><h3>Suivi des sorties ${O.busy ? '<i class="spin"></i>' : ''}</h3><ul class="tree">${node(O.root)}</ul><p class="muted small">${esc(O.note || '')}</p></section>`;
}
function tracePath(P) {
  if (P.error) return `<section class="box"><h3>Chemin</h3><p class="err-t">${esc(P.error)}</p></section>`;
  if (!P.path) return `<section class="box"><h3>Chemin</h3><p class="muted">Aucun chemin de transferts entre ${short(P.from)} et ${short(P.to)} dans les ${P.nodes} adresses et ${P.edges} liens récupérés.</p>
    <p class="small">Le chemin peut exister plus loin : analysez d'autres wallets (onglet Wallets) ou lancez « Suivre les sorties », puis réessayez.</p></section>`;
  return `<section class="box"><h3>Chemin trouvé : ${P.path.length} saut${P.path.length > 1 ? 's' : ''}</h3><ol class="chain">${hopRow({ addr: P.from })}${P.path.map((e) => hopRow({ addr: e.to, via: true, amount: e.sol, time: e.last, sig: e.sigs[0] })).join('')}</ol>
  <p class="muted small">Chaque saut est un transfert réel (sens de l'argent respecté). ${P.path.length > 1 ? `Intermédiaires : ${P.path.slice(0, -1).map((e) => short(e.to)).join(', ')}.` : ''}</p></section>`;
}

async function runFundingTrace(from, depth) {
  const run = S.run, T = S.trace;
  T.busy = true; T.funding = { hops: [{ addr: from }], busy: true, stop: '' }; render();
  try {
    let cur = from;
    for (let i = 0; i < depth; i++) {
      const lab = labelFor(cur);
      if (lab && lab.kind === 'exchange') { T.funding.stop = `Rupture de traçabilité : ${lab.name} est un exchange. On ne peut pas savoir quel client a retiré ces fonds.`; break; }
      const w = W(cur);
      if (!w.origin || !w.origin.funder && w.origin.reached !== true) {
        const st = step(`Deep Trace : premier financement de ${short(cur)}`);
        const o = await walletOrigin(cur, S.depth.walletOrigin, run, st);
        w.origin = o;
        if (!o.reached && !o.providerEdge) { st.warn(`Début non atteint (${fmt(o.scanned)} transactions)`); T.funding.stop = `Arrêt : l'historique de ${short(cur)} est trop long pour atteindre sa première transaction à cette profondeur.`; break; }
        const [state, msg] = originMessage(o, cur);
        if (state === 'warn') st.warn(msg); else st.done(msg);
      }
      const f = w.origin.funder;
      if (w.origin.providerEdge && !f) { T.funding.stop = `Arrêt : l'historique gardé par le fournisseur (depuis le ${fDT(w.origin.limitedFrom.time)}) ne montre pas d'où viennent les fonds de ${short(cur)}.`; break; }
      if (!f) { T.funding.stop = w.origin.method === 'helius' ? `Arrêt : ${w.origin.ff.empty ? `${short(cur)} n'a aucune transaction réussie.` : `aucune entrée de SOL ni de token dans les ${w.origin.scanned} premières transactions de ${short(cur)} : premier financement non identifié.`}` : `Arrêt : aucun transfert de SOL entrant trouvé dans les premières transactions de ${short(cur)} (financé autrement, par exemple via un token ou un programme).`; break; }
      role(f.funder, 'Financeur (Deep Trace)');
      T.funding.hops[T.funding.hops.length - 1].funder = f;
      if (f.partial) T.funding.note = 'Historique du fournisseur limité : certains sauts sont « le plus ancien financement visible », pas forcément le premier.';
      if (T.funding.hops.some((h) => h.addr === f.funder)) { T.funding.stop = 'Boucle détectée : cette adresse apparaît déjà dans la chaîne.'; break; }
      T.funding.hops.push({ addr: f.funder });
      cur = f.funder; render();
      if (i === depth - 1) T.funding.stop = `Profondeur maximale (${depth}) atteinte.`;
    }
  } catch (e) { if (!(e instanceof Cancelled)) T.funding.stop = `Erreur : ${e.message}`; }
  T.funding.busy = false; T.busy = false; render();
}

async function runOutTrace(from, depth, fan) {
  const run = S.run, T = S.trace;
  T.busy = true;
  const root = { addr: from, kids: [] };
  T.out = { root, busy: true, note: '' }; render();
  let count = 0;
  const visited = new Set([from]);
  async function expand(node, level) {
    if (level >= depth) return;
    const lab = labelFor(node.addr);
    if (lab) { node.stop = lab.kind === 'exchange' ? `${lab.name} : rupture de traçabilité` : `${lab.name} (programme)`; return; }
    const w = W(node.addr);
    if (!S.lists.has(node.addr) || S.lists.get(node.addr).items.length < 30) {
      const st = step(`Deep Trace : sorties de ${short(node.addr)}`);
      try { const r = await fetchHistory(node.addr, 50, run, st); st.done(`${r.got} transactions`); w.scanned = r.got; } catch (e) { if (e instanceof Cancelled) throw e; st.fail(e); node.stop = 'Erreur de lecture'; return; }
    }
    const outs = [];
    for (const t of S.lists.get(node.addr).items) for (const tr of t.transfers) {
      if (t.ok && tr.from === node.addr && tr.asset === 'SOL' && tr.to && tr.to !== node.addr && tr.amount >= 0.01 && tr.kind === 'transfer') outs.push({ to: tr.to, amount: tr.amount, time: t.time, sig: t.signature });
    }
    outs.sort((a, b) => b.amount - a.amount);
    try { await classifyAddrs(outs.slice(0, 40).map((o) => o.to), run); } catch (e) { if (e instanceof Cancelled) throw e; }
    const picked = [];
    let skipped = 0;
    for (const o of outs) {
      if (picked.length >= fan) break;
      if (picked.some((p) => p.to === o.to)) continue;
      if (isProgramish(o.to)) { skipped++; continue; } // pools / bonding curves: the money is traded, not sent to a person
      picked.push(o);
    }
    if (!picked.length) { node.stop = skipped ? 'Seulement des envois vers des pools ou programmes (achats / ventes)' : 'Aucun envoi de SOL vers un wallet dans les transactions lues'; return; }
    for (const o of picked) {
      const kid = { addr: o.to, edge: o, kids: [] };
      node.kids.push(kid); count++;
      if (visited.has(o.to)) { kid.stop = 'Déjà visité (boucle)'; continue; }
      visited.add(o.to); render();
      if (count > 24) { kid.stop = 'Limite de 25 adresses atteinte'; continue; }
      await expand(kid, level + 1);
    }
  }
  try { await expand(root, 0); T.out.note = `Basé sur les 50 dernières transactions de chaque adresse ; seuls les envois ≥ 0,01 SOL vers des wallets sont suivis (les pools et bonding curves, qui correspondent à des achats, sont ignorés). ${count} adresse${count > 1 ? 's' : ''} explorée${count > 1 ? 's' : ''}.`; }
  catch (e) { if (!(e instanceof Cancelled)) T.out.note = `Erreur : ${e.message}`; }
  T.out.busy = false; T.busy = false; render();
}

function runPath(from, to) {
  const T = S.trace;
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(to)) { T.path = { error: 'Adresse de destination invalide.' }; render(); return; }
  const E = edges();
  const adj = new Map();
  for (const e of E) { if (!adj.has(e.from)) adj.set(e.from, []); adj.get(e.from).push(e); }
  const prev = new Map([[from, null]]);
  const q = [from];
  while (q.length) {
    const a = q.shift();
    if (a === to) break;
    for (const e of adj.get(a) || []) if (!prev.has(e.to)) { prev.set(e.to, e); q.push(e.to); }
  }
  let path = null;
  if (prev.has(to)) { path = []; let c = to; while (prev.get(c)) { const e = prev.get(c); path.unshift(e); c = e.from; } }
  T.path = { from, to, path, nodes: new Set(E.flatMap((e) => [e.from, e.to])).size, edges: E.length };
  render();
}

// ---------------- Evidence
function evidence() {
  const CATS = { facts: ['verified', 'direct'], links: ['shared', 'indirect'], hyp: ['probable', 'hypothesis', 'unknown'] };
  const RA = relations();
  const R = RA.filter((r) => inPeriod(r.time) && (F().cat === 'all' || CATS[F().cat].includes(r.cat)));
  if (RA.length && !R.length) return `${filtersBar('evidence')}${empty(`Aucune des ${RA.length} preuves ne correspond aux filtres.`)}`;
  if (!R.length) return empty(running() ? 'Collecte des preuves…' : 'Aucune relation établie dans les données analysées.');
  const order = ['verified', 'direct', 'shared', 'indirect', 'probable', 'hypothesis', 'unknown'];
  R.sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat) || (b.time || 0) - (a.time || 0));
  const legend = order.map((c) => `<li>${badge(c)} <span class="muted small">${({ verified: 'fait lu directement dans une transaction', direct: 'transfert entre deux adresses', indirect: 'lien via une adresse intermédiaire', shared: 'même source de premier financement', probable: 'montants et horaires proches : hypothèse', hypothesis: 'déduction non vérifiée', unknown: 'information présente mais non concluante' })[c]}</span></li>`).join('');
  return `${filtersBar('evidence')}${R.length < RA.length ? `<p class="muted small f-note">${R.length} preuves affichées sur ${RA.length}.</p>` : ''}${sectionHead('Evidence', 'Toutes les relations affichées dans l\'enquête, classées des faits vérifiés aux hypothèses, avec les transactions qui les prouvent.', 'evidence')}
  <ul class="legend">${legend}</ul>
  <div class="ev">${R.slice(0, 500).map((r) => `<article class="ev-i">${badge(r.cat)}<h4>${esc(r.title)}</h4><p>${esc(r.text)}</p>
  <div class="ev-s">${[...new Set(r.sigs)].slice(0, 4).map((s) => sigLink(s)).join(' ')}${new Set(r.sigs).size > 4 ? `<span class="muted small">+${new Set(r.sigs).size - 4} autres</span>` : ''}</div></article>`).join('')}</div>`;
}

const TABS = { overview, transfers, transactions, wallets, tokens: relatedTokens, connections, exchanges, trace, evidence };

// ---------------------------------------------------------------- CSV
function csv(kind) {
  let cols = [], rows = [];
  if (kind === 'transfers') {
    cols = ['date', 'de', 'role_de', 'vers', 'role_vers', 'montant', 'actif', 'ce_que_c_est', 'signature'];
    rows = transferRows().map((r) => [r.t.time ? new Date(r.t.time * 1000).toISOString() : '', r.tr.from, (who(r.tr.from) || [''])[0], r.tr.to, (who(r.tr.to) || [''])[0], r.tr.amount, r.tr.asset === 'SOL' ? 'SOL' : r.tr.asset, meaning(r), r.t.signature]);
  } else if (kind === 'transactions') {
    const focus = S.txFocus; const L = S.lists.get(focus);
    cols = ['date', 'heure', 'type', 'source', 'destination', 'montant', 'actif', 'variation_sol_adresse', 'frais_sol', 'statut', 'signature'];
    rows = L.items.map((t) => { const m = txMain(t, focus); return [fDate(t.time), fTime(t.time), t.type, m && m.from, m && m.to, m && m.amount, m && (m.asset === 'SOL' ? 'SOL' : m.asset), t.focusSol, t.fee, t.ok ? 'ok' : 'échouée', t.signature]; });
  } else if (kind === 'wallets') {
    cols = ['adresse', 'raisons', 'sol_recu_de_l_adresse', 'sol_envoye_a_l_adresse', 'nb_transactions_preuve', 'libelle', 'premiere_transaction', 'age', 'compte'];
    rows = walletRows().map((r) => { const b = birthOf(r.addr), st = ageState(r.addr); return [r.addr, [...r.roles].join(' | '), r.out, r.in, new Set(r.sigs).size, (labelFor(r.addr) || {}).name, b && b.exact ? new Date(b.time * 1000).toISOString() : '', st === 'fresh' ? 'moins de 7 jours' : st === 'old' ? 'plus de 7 jours' : 'non verifie', counted(r.addr) ? 'oui' : 'non']; });
  } else if (kind === 'tokens') {
    cols = ['nom', 'symbole', 'mint', 'date_creation', 'initialisateur', 'wallet_createur', 'plateforme', 'signature', 'lien_pourcent', 'niveau', 'raisons', 'preuves', 'liquidite_usd', 'capitalisation_usd'];
    rows = [...S.related.values()].filter((r) => r.mint !== S.target).map((r) => { const l = tokenLink(r) || {}; return [(S.meta[r.mint] || {}).name, (S.meta[r.mint] || {}).symbol, r.mint, r.time ? new Date(r.time * 1000).toISOString() : '', r.feePayer, r.creator, r.launchpad, r.sig, l.score, l.score == null ? '' : l.same ? 'Même wallet' : LVL(l.score)[0], (l.reasons || []).map((x) => x.text).join(' | '), (l.reasons || []).map((x) => x.sig).filter(Boolean).join(' '), (S.meta[r.mint] || {}).liquidity ?? '', (S.meta[r.mint] || {}).mcap ?? '']; }).sort((x, y) => (y[8] || 0) - (x[8] || 0));
  } else if (kind === 'connections') {
    cols = ['de', 'vers', 'sol', 'tokens', 'nb_transactions', 'premiere', 'derniere', 'signatures'];
    rows = edges().filter((e) => isKey(e.from) || isKey(e.to)).map((e) => [e.from, e.to, e.sol, Object.entries(e.tokens).map(([m, v]) => `${v} ${m}`).join(' | '), e.count, e.first !== Infinity ? new Date(e.first * 1000).toISOString() : '', e.last ? new Date(e.last * 1000).toISOString() : '', e.sigs.join(' ')]);
  } else if (kind === 'exchanges') {
    cols = ['sens', 'exchange', 'source', 'destination', 'montant', 'actif', 'date', 'signature'];
    rows = exchangeFlows().map((f) => [f.dir, f.ex, f.from, f.to, f.amount, f.asset, f.time ? new Date(f.time * 1000).toISOString() : '', f.sig]);
  } else if (kind === 'evidence') {
    cols = ['categorie', 'titre', 'explication', 'adresse_a', 'adresse_b', 'signatures'];
    rows = relations().map((r) => [CAT[r.cat][0], r.title, r.text, r.a, r.b, [...new Set(r.sigs)].join(' ')]);
  }
  const q = (v) => { const s = v == null ? '' : String(v); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const body = [cols, ...rows].map((r) => r.map(q).join(',')).join('\n');
  const blob = new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `memeforensic-${kind}-${(S.target || 'resultat').slice(0, 8)}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------------------------------------------------------------- watchlist (real polling)
const getWatch = () => store.get('watch', []);
const setWatch = (w) => { store.set('watch', w); $('#watchCount').textContent = w.length; renderWatch(); };
const getAlerts = () => store.get('alerts', []);
function addWatch(address, name) {
  const w = getWatch();
  if (w.some((x) => x.address === address)) return;
  if (w.length >= 10) { toast('Watchlist pleine (10 adresses maximum).'); return; }
  w.push({ address, name: name || null, kind: S && S.mode === 'token' ? 'token' : 'wallet', added: Date.now(), latest: null, known: [], lastCheck: null, error: null });
  setWatch(w); toast('Ajouté à la watchlist.'); pollWatch(); render();
}
function renderWatch() {
  const w = getWatch();
  $('#watchList').innerHTML = w.length ? `<ul class="wl">${w.map((x) => `<li><div><b>${esc(x.name || short(x.address, 5))}</b> <span class="muted small">${x.kind}</span><br><span class="muted small">${x.lastCheck ? `vérifié à ${new Date(x.lastCheck).toLocaleTimeString('fr-FR')}` : 'en attente'}${x.error ? ` · <span class="err-t">${esc(x.error)}</span>` : ''}</span></div>
    <div><button class="mini" data-inv="${x.address}" title="Investiguer">${ICON.search}</button><button class="link small" data-unwatch="${x.address}">Retirer</button></div></li>`).join('')}</ul>` : '<p class="muted">Aucune adresse surveillée. Lancez une enquête puis cliquez « Surveiller ».</p>';
  const A = getAlerts();
  $('#alerts').innerHTML = A.length ? `<ul class="al">${A.slice(0, 80).map((a) => `<li class="a-${a.kind}"><b>${esc(a.title)}</b><span>${esc(a.text)}</span><span class="muted small">${new Date(a.at * 1000 || a.seen).toLocaleString('fr-FR')} · ${sigLink(a.sig)}</span></li>`).join('')}</ul><button class="link small" id="clearAlerts">Effacer les alertes</button>` : '<p class="muted small">Aucune alerte pour l\'instant.</p>';
}
let polling = false;
async function pollWatch() {
  if (polling) return; polling = true;
  try {
    const list = getWatch();
    const th = Number($('#bigThreshold').value) || 10;
    for (const x of list) {
      try {
        const d = await api('watch', { address: x.address, until: x.latest || '' });
        x.error = null; x.lastCheck = Date.now();
        if (!x.latest) { x.latest = d.latest; continue; }
        if (d.latest) x.latest = d.latest;
        const known = new Set(x.known || []);
        const items = d.items.slice().reverse();
        const burst = items.length >= 10;
        for (const t of items) {
          if (!t.ok) continue;
          const name = x.name || short(x.address);
          const big = t.transfers.find((tr) => tr.asset === 'SOL' && tr.amount >= th && (tr.from === x.address || tr.to === x.address || x.kind === 'token'));
          const alerts = [];
          if (t.type === 'Achat') alerts.push(['buy', `Achat · ${name}`, `${fmt(Math.abs(t.focusSol || 0))} SOL dépensés`]);
          else if (t.type === 'Vente') alerts.push(['sell', `Vente · ${name}`, `${fmt(Math.abs(t.focusSol || 0))} SOL reçus`]);
          else if (t.type === 'Création de token') alerts.push(['new', `Nouveau token créé · ${name}`, (t.createdMints || []).map((c) => short(c.mint)).join(', ')]);
          else if (x.kind === 'token') alerts.push(['tx', `Transaction sur ${name}`, t.type]);
          else alerts.push(['tx', `Nouvelle transaction · ${name}`, t.type]);
          if (big) alerts.push(['big', `Transfert important · ${name}`, `${fmt(big.amount)} SOL de ${short(big.from)} vers ${short(big.to)}`]);
          if (x.kind !== 'token') for (const tr of t.transfers) {
            const o = tr.from === x.address ? tr.to : tr.to === x.address ? tr.from : null;
            if (o && !known.has(o) && known.size) { alerts.push(['conn', `Nouvelle connexion · ${name}`, `Premier échange observé avec ${short(o)}`]); }
            if (o) known.add(o);
          }
          for (const [kind, title, text] of alerts) pushAlert({ kind, title, text, sig: t.signature, at: t.time, seen: Date.now() });
        }
        if (burst) pushAlert({ kind: 'big', title: `Activité inhabituelle · ${x.name || short(x.address)}`, text: `${d.items.length}${d.more ? '+' : ''} transactions depuis la dernière vérification`, sig: d.items[0].signature, at: d.items[0].time, seen: Date.now() });
        x.known = [...known].slice(-500);
      } catch (e) { x.error = e.message; x.lastCheck = Date.now(); }
    }
    store.set('watch', list.map((x) => { const cur = getWatch().find((y) => y.address === x.address); return cur ? x : null; }).filter(Boolean));
    renderWatch();
  } finally { polling = false; }
}
function pushAlert(a) {
  const A = getAlerts();
  if (A.some((x) => x.sig === a.sig && x.title === a.title)) return;
  A.unshift(a); store.set('alerts', A.slice(0, 200));
  if ('Notification' in window && Notification.permission === 'granted') { try { new Notification(a.title, { body: a.text, icon: 'img/mark.svg' }); } catch { /* ignore */ } }
  const n = $('#watchCount'); n.classList.add('ping'); setTimeout(() => n.classList.remove('ping'), 1200);
}

// ---------------------------------------------------------------- search box
function saveRecent(q) { const r = store.get('recent', []).filter((x) => x.q !== q); r.unshift({ q, at: Date.now() }); store.set('recent', r.slice(0, 8)); renderRecent(); }
function renderRecent() {
  const r = store.get('recent', []);
  $('#recent').innerHTML = r.length ? `<span class="muted small">Récentes</span>${r.map((x) => `<button class="chip mono" data-inv="${esc(x.q)}" title="${esc(x.q)}">${esc(short(x.q, 5))}</button>`).join('')}<button class="link small" id="clearRecent">effacer</button>` : '';
}
let detTimer = null, detSeq = 0;
function onInput() {
  const v = $('#q').value.trim();
  $('#clearBtn').hidden = !v;
  clearTimeout(detTimer);
  const el = $('#detect');
  if (!v) { el.innerHTML = ''; el.className = 'detect'; return; }
  // two addresses: dev comparison
  if (v.split(/[\s,;]+/).filter((x) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(x)).length === 2) { el.className = 'detect ok'; el.innerHTML = '<span class="dot"></span><b>Deux tokens</b> · comparaison des devs'; return; }
  // instant local check, then a real lookup
  const local = /^0x[0-9a-fA-F]{40}$/.test(v) ? ['warn', 'Adresse EVM : Ethereum, Base et BNB Chain ne sont pas encore pris en charge.']
    : /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v) ? ['', 'Adresse Solana · vérification…'] : /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(v) ? ['', 'Signature Solana · vérification…'] : ['err', 'Format non reconnu.'];
  el.className = `detect ${local[0]}`; el.textContent = local[1];
  if (local[0]) return;
  const seq = ++detSeq;
  detTimer = setTimeout(async () => {
    try {
      const d = await api('detect', { q: v });
      if (seq !== detSeq) return;
      el.className = `detect ${d.valid ? (d.supported ? 'ok' : 'warn') : 'err'}`;
      el.innerHTML = `<span class="dot"></span><b>${esc(typeLabel(d))}</b> · ${esc(d.network || '')}${d.label ? ` · ${esc(d.label.name)}` : ''}${d.message ? ` <span class="muted">— ${esc(d.message)}</span>` : ''}`;
    } catch (e) { if (seq === detSeq) { el.className = 'detect err'; el.textContent = e.message; } }
  }, 450);
}

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), 2200); }

// ---------------------------------------------------------------- events
// an icon that fails to load is replaced by the coloured initial (and not requested again)
document.addEventListener('error', (e) => {
  const im = e.target;
  if (!im || !im.classList || !im.classList.contains('svc-logo')) return;
  svcDead.add(im.dataset.site);
  const i = document.createElement('i'); i.style.background = im.dataset.col; i.textContent = im.dataset.ch; im.replaceWith(i);
}, true);
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'cmpForm' || !S) return;
  e.preventDefault();
  const v = ($('#cmpQ').value || '').trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v)) { toast('Collez le CA d\'un autre token.'); return; }
  const q = `${S.target} ${v}`; $('#q').value = q; investigate(q);
});
$('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); const v = $('#q').value.trim(); if (!v) { $('#q').focus(); toast('Collez une adresse, un CA ou une signature.'); return; } investigate(v); });
$('#q').addEventListener('input', onInput);
$('#clearBtn').addEventListener('click', () => { $('#q').value = ''; onInput(); $('#q').focus(); });
$('#pasteBtn').addEventListener('click', async () => {
  try { const t = await navigator.clipboard.readText(); $('#q').value = t.trim(); onInput(); $('#q').focus(); }
  catch { toast('Le navigateur bloque la lecture du presse-papiers : collez avec Ctrl+V / ⌘V.'); }
});
for (const b of $$('#tabs [data-tab]')) b.insertAdjacentHTML('afterbegin', ico(TAB_ICO[b.dataset.tab] || 'flag'));
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
$('#watchBtn').addEventListener('click', () => { $('#watch').hidden = false; renderWatch(); });
$('#watchClose').addEventListener('click', () => { $('#watch').hidden = true; });
$('#notifBtn').addEventListener('click', async () => { if (!('Notification' in window)) return toast('Notifications non disponibles dans ce navigateur.'); const p = await Notification.requestPermission(); toast(p === 'granted' ? 'Notifications activées.' : 'Notifications refusées.'); });
$('#bigThreshold').value = store.get('th', 10);
$('#bigThreshold').addEventListener('change', (e) => store.set('th', Number(e.target.value) || 10));

document.addEventListener('click', async (e) => {
  const c = e.target.closest('[data-copy]');
  if (c) { e.preventDefault(); try { await navigator.clipboard.writeText(c.dataset.copy); toast('Copié.'); } catch { toast('Copie impossible : sélectionnez le texte.'); } return; }
  const inv = e.target.closest('[data-inv]');
  if (inv) { e.preventDefault(); $('#watch').hidden = true; $('#q').value = inv.dataset.inv; onInput(); window.scrollTo({ top: 0 }); investigate(inv.dataset.inv); return; }
  if (!S) {
    if (e.target.id === 'clearRecent') { store.set('recent', []); renderRecent(); }
    const un0 = e.target.closest('[data-unwatch]'); if (un0) setWatch(getWatch().filter((x) => x.address !== un0.dataset.unwatch));
    if (e.target.id === 'clearAlerts') { store.set('alerts', []); renderWatch(); }
    return;
  }
  const card = e.target.closest('.card[data-tab]'); if (card) { setTab(card.dataset.tab); $('#tabs').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  if (e.target.closest('[data-rerun]')) { investigate(S.q, { push: false }); return; }
  const w = e.target.closest('[data-watch]'); if (w) { addWatch(w.dataset.watch, S.token ? (S.token.symbol || S.token.name) : null); return; }
  const un = e.target.closest('[data-unwatch]'); if (un) { setWatch(getWatch().filter((x) => x.address !== un.dataset.unwatch)); render(); return; }
  if (e.target.id === 'clearAlerts') { store.set('alerts', []); renderWatch(); return; }
  if (e.target.id === 'clearRecent') { store.set('recent', []); renderRecent(); return; }
  const cs = e.target.closest('[data-csv]'); if (cs) { csv(cs.dataset.csv); return; }
  if (e.target.closest('[data-maxjson]')) { maxJson(); return; }
  const more = e.target.closest('[data-more]');
  if (more) {
    S.busyMore = true; render();
    const a = more.dataset.more, L = S.lists.get(a), run = S.run;
    try { await fetchHistory(a, L.items.length + 50, run, null); collectCreated(a); await finalizeTokens(run); } catch (err) { if (!(err instanceof Cancelled)) toast(err.message); }
    if (S.run === run) { S.busyMore = false; render(); }
    return;
  }
  const co = e.target.closest('[data-continue]');
  if (co && S && S.finished) {
    const run = S.run, m = mainWallet();
    S.depth = { ...S.depth, levels: (S.depth.levels || 3) + 2, chain: (S.depth.chain || 1) + 4 };
    S.finished = false; $('#progress').open = true; renderSteps();
    try { await cascade(m, run); await finalizeTokens(run); await groupAges(run); } catch (err) { if (!(err instanceof Cancelled)) console.error(err); }
    if (S.run === run) finish();
    return;
  }
  const ex = e.target.closest('[data-expand]');
  if (ex) {
    const a = ex.dataset.expand, run = S.run;
    S.finished = false; $('#progress').open = true;
    try { await analyzeWallet(a, { tx: S.depth.cascadeTx || 50, origin: S.depth.walletOrigin, run, label: `Wallet ${short(a)}` }); await finalizeTokens(run); } catch (err) { if (!(err instanceof Cancelled)) toast(err.message); }
    if (S.run === run) finish();
    return;
  }
  const tr = e.target.closest('[data-trace]');
  if (tr) {
    const k = tr.dataset.trace, from = tr.dataset.from;
    S.finished = false;
    if (k === 'funding') await runFundingTrace(from, Number($('#tfDepth').value));
    else if (k === 'out') await runOutTrace(from, Number($('#toDepth').value), Number($('#toFan').value));
    else runPath(from, ($('#tpTo').value || '').trim());
    if (S) finish();
    return;
  }
  const td = e.target.closest('[data-txd]');
  if (td) { const t = S.txIndex.get(td.dataset.txd); $('#txd').innerHTML = `<div class="modal" role="dialog"><div class="modal-in"><button class="icon close" data-close="1" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>${txDetail(t)}</div></div>`; return; }
  if (e.target.closest('[data-close]') || e.target.classList.contains('modal')) { $('#txd').innerHTML = ''; }
});
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-ftoggle]') && S) { F().open = !F().open; store.set('fOpen', F().open); render(); return; }
  if (e.target.closest('[data-freset]') && S) { Object.assign(F(), { period: 0, min: 0, age: 'all', wmin: 0, cat: 'all', asset: 'all', who: 'all', trades: false }); store.set('fPeriod', 0); store.set('fMin2', 0); store.set('fAge', 'all'); store.set('fAsset', 'all'); render(); return; }
  const p = e.target.closest('[data-period]');
  if (p && S) { F().period = Number(p.dataset.period); store.set('fPeriod', F().period); render(); return; }
  const g = e.target.closest('[data-goto]');
  if (g && S) setTab(g.dataset.goto);
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'view') { store.set('view', e.target.value); if (S) { if (e.target.value === 'all' && S.tab !== 'overview') setTab('overview'); else render(); } return; }
  if (e.target.id === 'fAge' && S) { F().age = e.target.value; store.set('fAge', F().age); render(); }
  if (e.target.id === 'fWmin' && S) { F().wmin = Number(e.target.value) || 0; render(); }
  if (e.target.id === 'fCat' && S) { F().cat = e.target.value; render(); }
  if (e.target.id === 'fMin' && S) { F().min = Number(e.target.value) || 0; store.set('fMin2', F().min); render(); }
  if (e.target.id === 'fAsset' && S) { F().asset = e.target.value; store.set('fAsset', F().asset); render(); }
  if (e.target.id === 'fWho' && S) { F().who = e.target.value; render(); }
  if (e.target.id === 'fTrades' && S) { F().trades = e.target.checked; render(); }
  if (e.target.id === 'txFocus' && S) { S.txFocus = e.target.value; render(); }
  if (e.target.id === 'showFailed' && S) { S.showFailed = e.target.checked; render(); }
  if (e.target.id === 'relMin' && S) { S.relMin = Number(e.target.value) || 0; render(); }
  if (e.target.id === 'relAll' && S) { S.relAll = e.target.value === '1'; render(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('#watch').hidden = true; const m = $('#txd'); if (m) m.innerHTML = ''; }
  if (e.key === 'Enter' && e.target.matches('.card[data-tab], g.n[data-inv]')) e.target.click();
});
addEventListener('popstate', () => { const q = new URLSearchParams(location.search).get('q'); if (q) { $('#q').value = q; investigate(q, { push: false }); } });

// ---------------------------------------------------------------- start
(async function init() {
  renderRecent();
  $('#watchCount').textContent = getWatch().length;
  try {
    const st = await api('status');
    window.__mfStatus = st;
    const p = $('#prov'); p.hidden = false;
    p.className = `prov ${st.onlyPublic ? 'lim' : 'ok'}`;
    p.innerHTML = `<i></i>${st.onlyPublic ? `RPC public · historique depuis le ${st.historyFrom ? fDate(st.historyFrom) : '?'}` : esc(st.providers[0])}`;
    p.title = st.limits || `Sources : ${st.providers.join(', ')}`;
    $('#footProv').textContent = `Sources : ${st.providers.join(', ')} · Jupiter`;
  } catch (e) {
    const p = $('#prov'); p.hidden = false; p.className = 'prov err'; p.innerHTML = '<i></i>API indisponible'; p.title = e.message;
  }
  { const v = store.get('view', 'all'); if ($('#view') && [...$('#view').options].some((o) => o.value === v)) $('#view').value = v; }
  const q = new URLSearchParams(location.search).get('q');
  if (q) { $('#q').value = q; onInput(); investigate(q, { push: false }); }
  setInterval(() => { if (getWatch().length) pollWatch(); }, 30000);
  if (getWatch().length) pollWatch();
  setInterval(() => { if (S && !S.finished) renderSteps(); }, 1000);
})();

export { S };
