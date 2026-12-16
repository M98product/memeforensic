// Live tracking: one Helius webhook watches the selected wallets (favorites + ranked Smart Wallets),
// each delivered transaction is turned into an alert only when it really is a buy, a sell or a large transfer.
// Costs: 1 credit per transaction delivered, 100 credits each time the list of watched wallets is changed.
import { createHash } from 'node:crypto';
import { ApiError } from './rpc.js';
import { isAddress } from './core.js';
import { labelOf, WSOL } from './constants.js';
import { redisPipeline, usageAdd } from './cache.js';

const STABLES = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
const MAX_WATCHED = 50, NOISY_PER_DAY = 1500, GROUP_WINDOW = 3600;
const day = () => new Date().toISOString().slice(0, 10);
export const hookSecret = (env) => env.WEBHOOK_SECRET || createHash('sha256').update(`${env.HELIUS_API_KEY || ''}|mf-hook`).digest('hex');
export function requireAdmin(env, headers = {}) {
  if (env.ADMIN_TOKEN && headers['x-admin-token'] !== env.ADMIN_TOKEN) throw new ApiError('FORBIDDEN', 'Action réservée : jeton administrateur requis (ADMIN_TOKEN).', 403);
}
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

// ---------- one delivered transaction → alerts (pure, tested) ----------
export function alertsFromTx(tx, watched, cfg = {}) {
  const out = [];
  if (!tx || !tx.signature || tx.transactionError) return out;
  const acc = tx.accountData || [];
  const involved = new Set();
  for (const a of acc) { if (watched.has(a.account)) involved.add(a.account); for (const c of a.tokenBalanceChanges || []) if (watched.has(c.userAccount)) involved.add(c.userAccount); }
  for (const w of involved) {
    const native = Number((acc.find((a) => a.account === w) || {}).nativeBalanceChange || 0) / 1e9;
    const tok = {};
    for (const a of acc) for (const c of a.tokenBalanceChanges || []) {
      if (c.userAccount !== w || !c.rawTokenAmount) continue;
      tok[c.mint] = (tok[c.mint] || 0) + Number(c.rawTokenAmount.tokenAmount) / 10 ** Number(c.rawTokenAmount.decimals || 0);
    }
    const solSide = native + (tok[WSOL] || 0);
    const others = Object.entries(tok).filter(([m, d]) => m !== WSOL && !STABLES.has(m) && d !== 0);
    const base = { t: tx.timestamp || Math.floor(Date.now() / 1000), sig: tx.signature, wallet: w, source: tx.source || null };
    if (others.length === 1) {
      const [mint, d] = others[0];
      if (d > 0 && solSide < -0.005) out.push({ ...base, kind: 'buy', mint, qty: d, sol: -solSide, price: -solSide / d });
      else if (d < 0 && solSide > 0.0005) out.push({ ...base, kind: 'sell', mint, qty: -d, sol: solSide, price: solSide / -d });
    } else if (others.length > 1 && others.every(([, d]) => d > 0) && solSide < -0.005) {
      // several tokens bought in one transaction: the SOL amount is the total, the price per token is not known
      for (const [mint, d] of others) out.push({ ...base, kind: 'buy', mint, qty: d, sol: -solSide, price: null, multi: others.length });
    } else if (others.length > 1 && others.every(([, d]) => d < 0) && solSide > 0.0005) {
      for (const [mint, d] of others) out.push({ ...base, kind: 'sell', mint, qty: -d, sol: solSide, price: null, multi: others.length });
    } else if (!others.length && Math.abs(native) >= (cfg.bigSol || 10)) {
      out.push({ ...base, kind: native < 0 ? 'out' : 'in', sol: Math.abs(native) });
    }
  }
  return out;
}

// ---------- webhook receiver ----------
export async function receive(env, headers, body) {
  const given = String(headers.authorization || '');
  const okAuth = given === hookSecret(env) || given === `Bearer ${hookSecret(env)}`;
  // last delivery attempt, for diagnosis (never stores the secret)
  await redisPipeline([['SET', 'mf:lt:dbg', JSON.stringify({ at: Date.now(), ok: okAuth, authLength: given.length, items: Array.isArray(body) ? body.length : typeof body, agent: String(headers['user-agent'] || '').slice(0, 60) }), 'EX', 86400]]);
  if (!okAuth) throw new ApiError('FORBIDDEN', 'Signature du webhook invalide.', 401);
  const txs = Array.isArray(body) ? body : [];
  if (!txs.length) return { received: 0 };
  const st = await redisPipeline([['GET', 'mf:lt:hook'], ['GET', 'mf:lt:cfg']]);
  if (!st) throw new ApiError('NOT_CONFIGURED', 'Base Redis non connectée.', 501);
  const hook = parse(st[0], null), cfg = parse(st[1], {});
  const watched = new Set(hook ? hook.addresses : []);
  await usageAdd('webhook', txs.length, 1); // 1 credit per delivered transaction
  let alerts = [];
  for (const tx of txs) alerts.push(...alertsFromTx(tx, watched, cfg));
  // duplicates (Helius may retry) and per-wallet activity counters
  const touched = [...new Set(txs.flatMap((tx) => (tx.accountData || []).map((a) => a.account).filter((a) => watched.has(a))))];
  const pre = await redisPipeline([
    ...alerts.map((a) => ['SET', `mf:lt:sig:${a.sig}:${a.wallet}:${a.mint || ''}`, 1, 'NX', 'EX', 3600]),
    ...touched.map((w) => ['HINCRBY', `mf:lt:cnt:${day()}`, w, 1]), ['EXPIRE', `mf:lt:cnt:${day()}`, 172800], ['SET', 'mf:lt:last', Date.now()],
  ]);
  alerts = alerts.filter((_, i) => pre[i] === 'OK');
  const noisy = touched.filter((w, i) => Number(pre[alerts.length + i]) > NOISY_PER_DAY);
  const cmds = noisy.flatMap((w) => [['SADD', 'mf:lt:black', w], ['SADD', 'mf:lt:noisy', w]]);
  // grouped buys: how many watched wallets bought the same token within the hour
  const buys = alerts.filter((a) => a.kind === 'buy');
  if (buys.length) {
    const r = await redisPipeline(buys.flatMap((a) => [['ZADD', `mf:lt:buy:${a.mint}`, a.t, a.wallet], ['EXPIRE', `mf:lt:buy:${a.mint}`, 6 * 3600], ['ZCOUNT', `mf:lt:buy:${a.mint}`, a.t - GROUP_WINDOW, '+inf']]));
    buys.forEach((a, i) => { a.buyers = Number(r[i * 3 + 2]) || 1; a.group = a.buyers >= 2; });
  }
  if (alerts.length) cmds.push(['LPUSH', 'mf:lt:alerts', ...alerts.map((a) => JSON.stringify(a))], ['LTRIM', 'mf:lt:alerts', 0, 499]);
  if (cmds.length) await redisPipeline(cmds);
  return { received: txs.length, alerts: alerts.length };
}

// ---------- watched list and Helius webhook ----------
async function watchedList() {
  const r = await redisPipeline([['SMEMBERS', 'mf:lt:fav'], ['SMEMBERS', 'mf:lt:black'], ['ZREVRANGEBYSCORE', 'mf:sw:rank', '+inf', 60, 'LIMIT', 0, 30]]);
  if (!r) throw new ApiError('NOT_CONFIGURED', 'La surveillance demande la base Redis.', 501);
  const black = new Set(r[1] || []);
  const fav = (r[0] || []).filter((a) => !black.has(a));
  const smart = (r[2] || []).filter((a) => !black.has(a) && !fav.includes(a));
  return { fav, smart, black: [...black], watched: [...fav, ...smart].slice(0, MAX_WATCHED) };
}

async function helius(env, method, path, body) {
  let last;
  for (const base of ['https://api.helius.xyz', 'https://api-mainnet.helius-rpc.com']) {
    try {
      const r = await fetch(`${base}/v0/webhooks${path}?api-key=${encodeURIComponent(env.HELIUS_API_KEY)}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      const text = await r.text();
      if (r.ok) return parse(text, {});
      last = new ApiError('PROVIDER_ERROR', `Helius a refusé la demande de webhook (HTTP ${r.status}) : ${text.slice(0, 200)}`, 502);
      if (r.status !== 404) break;
    } catch (e) { last = new ApiError('PROVIDER_UNAVAILABLE', `Helius ne répond pas : ${e.message}`, 503); }
  }
  throw last;
}

export async function sync(env, headers, host) {
  requireAdmin(env, headers);
  if (!env.HELIUS_API_KEY) throw new ApiError('NOT_CONFIGURED', 'La surveillance demande une clé Helius.', 501);
  const { watched } = await watchedList();
  const st = await redisPipeline([['GET', 'mf:lt:hook']]);
  const prev = parse(st[0], null);
  const same = prev && prev.addresses.length === watched.length && prev.addresses.every((a) => watched.includes(a));
  if (same) return { changed: false, watched: watched.length, credits: 0, message: 'La liste surveillée est déjà à jour.' };
  if (prev && Date.now() - prev.at < 120000) throw new ApiError('TOO_MANY', 'Une synchronisation vient d\'avoir lieu. Réessayez dans deux minutes (chaque synchronisation coûte 100 crédits).', 429);
  const url = `https://${host}/api/hook`;
  let id = prev && prev.id;
  if (!watched.length) {
    if (id) { await helius(env, 'DELETE', `/${id}`); await usageAdd('webhooksync', 100, 1); }
    await redisPipeline([['DEL', 'mf:lt:hook'], ['DEL', 'mf:lt:noisy']]);
    return { changed: true, watched: 0, credits: id ? 100 : 0, message: 'Surveillance arrêtée : aucun wallet à suivre.' };
  }
  const payload = { webhookURL: url, transactionTypes: ['ANY'], accountAddresses: watched, webhookType: 'enhanced', authHeader: hookSecret(env) };
  let res;
  const send = (p) => (id ? helius(env, 'PUT', `/${id}`, p) : helius(env, 'POST', '', p));
  try { res = await send(payload); }
  catch (e) { if (!/transactionTypes|ANY|type/i.test(e.message)) throw e; res = await send({ ...payload, transactionTypes: ['Any'] }); }
  id = res.webhookID || id;
  await usageAdd('webhooksync', 100, 1);
  await redisPipeline([['SET', 'mf:lt:hook', JSON.stringify({ id, at: Date.now(), url, addresses: watched })], ['DEL', 'mf:lt:noisy']]);
  return { changed: true, watched: watched.length, credits: 100, id, message: `Surveillance active sur ${watched.length} wallet${watched.length > 1 ? 's' : ''}.` };
}

export async function setList(env, headers, which, address, on) {
  requireAdmin(env, headers);
  if (!isAddress(address)) throw new ApiError('INVALID', 'Adresse invalide.', 400);
  if (which === 'fav' && on && labelOf(address)) throw new ApiError('INVALID', 'Cette adresse est un exchange ou un programme : la surveiller consommerait des milliers de crédits.', 400);
  const key = which === 'fav' ? 'mf:lt:fav' : 'mf:lt:black';
  const r = await redisPipeline([[on ? 'SADD' : 'SREM', key, address], ['SCARD', 'mf:lt:fav']]);
  if (!r) throw new ApiError('NOT_CONFIGURED', 'Base Redis non connectée.', 501);
  if (which === 'fav' && on && r[1] > MAX_WATCHED) { await redisPipeline([['SREM', key, address]]); throw new ApiError('TOO_MANY', `Limite de ${MAX_WATCHED} favoris atteinte.`, 400); }
  return { ok: true };
}

export async function setCfg(env, headers, q) {
  requireAdmin(env, headers);
  const cfg = { minSol: Math.max(0, Number(q.minSol) || 0), bigSol: Math.max(1, Number(q.bigSol) || 10) };
  await redisPipeline([['SET', 'mf:lt:cfg', JSON.stringify(cfg)]]);
  return cfg;
}

export async function feed(P, env) {
  const l = await watchedList();
  const r = await redisPipeline([['GET', 'mf:lt:hook'], ['GET', 'mf:lt:cfg'], ['LRANGE', 'mf:lt:alerts', 0, 149], ['GET', 'mf:lt:last'], ['SMEMBERS', 'mf:lt:noisy'], ['HGETALL', `mf:lt:cnt:${day()}`], ['HGETALL', 'mf:lt:names']]);
  const hook = parse(r[0], null), cfg = { minSol: 0, bigSol: 10, ...parse(r[1], {}) };
  const alerts = (r[2] || []).map((x) => parse(x, null)).filter(Boolean);
  const names = {}; for (let i = 0; r[6] && i + 1 < r[6].length; i += 2) names[r[6][i]] = parse(r[6][i + 1], null);
  const missing = [...new Set(alerts.map((a) => a.mint).filter((m) => m && !(m in names)))].slice(0, 50);
  if (missing.length) {
    try {
      const j = await P.jupiterTokens(missing);
      const cmds = [];
      for (const m of missing) { const t = j[m]; names[m] = t ? { symbol: t.symbol || null, name: t.name || null, icon: t.icon || null } : { symbol: null }; cmds.push(m, JSON.stringify(names[m])); }
      await redisPipeline([['HSET', 'mf:lt:names', ...cmds], ['EXPIRE', 'mf:lt:names', 7 * 86400]]);
    } catch { /* names stay unknown */ }
  }
  const counts = {}; for (let i = 0; r[5] && i + 1 < r[5].length; i += 2) counts[r[5][i]] = Number(r[5][i + 1]);
  const pending = hook ? !(hook.addresses.length === l.watched.length && hook.addresses.every((a) => l.watched.includes(a))) : l.watched.length > 0;
  return {
    active: !!hook, hook: hook ? { at: hook.at, watched: hook.addresses.length } : null, pendingSync: pending, adminRequired: !!env.ADMIN_TOKEN,
    favorites: l.fav, smart: l.smart, blacklist: l.black, noisy: r[4] || [], lastEvent: r[3] ? Number(r[3]) : null, eventsToday: Object.values(counts).reduce((a, b) => a + b, 0), counts,
    cfg, alerts: alerts.map((a) => ({ ...a, token: a.mint ? names[a.mint] || null : null })),
    costs: { event: '1 crédit par transaction reçue d\'un wallet surveillé', sync: '100 crédits à chaque modification de la liste surveillée', cap: `un wallet qui dépasse ${NOISY_PER_DAY} transactions par jour est mis en liste noire` },
  };
}

export async function diag(env, headers) {
  requireAdmin(env, headers);
  const r = await redisPipeline([['GET', 'mf:lt:dbg'], ['GET', 'mf:lt:hook']]);
  const hook = parse(r && r[1], null);
  let remote = null;
  if (hook && hook.id) { try { const w = await helius(env, 'GET', `/${hook.id}`); remote = { webhookURL: w.webhookURL, webhookType: w.webhookType, transactionTypes: w.transactionTypes, addresses: (w.accountAddresses || []).length, hasAuthHeader: !!w.authHeader, txnStatus: w.txnStatus, active: w.active }; } catch (e) { remote = { error: e.message }; } }
  return { lastDelivery: parse(r && r[0], null), hook: hook ? { at: hook.at, url: hook.url, watched: hook.addresses.length } : null, remote };
}
