// Token discovery and scoring. Market data comes from Jupiter (0 Helius credit): it is third-party
// data, shown as "estimated", never as on-chain verified. Deep, verified analysis of a selected
// token is the investigation in /app.
import { cacheGet, cacheSet, redisPipeline } from './cache.js';
import { ApiError } from './rpc.js';

const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const logScale = (v, lo, hi) => (v > 0 ? clamp((Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))) : 0);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function normalize(t, now = Date.now()) {
  const created = Date.parse((t.firstPool && t.firstPool.createdAt) || t.createdAt || '') || null;
  const s1 = t.stats1h || {}, s6 = t.stats6h || {}, s24 = t.stats24h || {}, s5 = t.stats5m || {}, a = t.audit || {};
  return {
    mint: t.id, name: t.name || null, symbol: t.symbol || null, icon: t.icon || null, dev: t.dev || null, launchpad: t.launchpad || null,
    createdAt: created, ageH: created ? (now - created) / 3600000 : null, graduated: !!t.graduatedAt,
    holders: num(t.holderCount), liquidity: num(t.liquidity), mcap: num(t.mcap), price: num(t.usdPrice),
    holderChange1h: num(s1.holderChange), holderChange6h: num(s6.holderChange), priceChange1h: num(s1.priceChange),
    volume1h: num(s1.buyVolume) != null || num(s1.sellVolume) != null ? (s1.buyVolume || 0) + (s1.sellVolume || 0) : null,
    volume24h: num(s24.buyVolume) != null || num(s24.sellVolume) != null ? (s24.buyVolume || 0) + (s24.sellVolume || 0) : null,
    buyVolume1h: num(s1.buyVolume), sellVolume1h: num(s1.sellVolume), volumeChange1h: num(s1.volumeChange),
    buys1h: num(s1.numBuys), sells1h: num(s1.numSells), traders1h: num(s1.numTraders), netBuyers1h: num(s1.numNetBuyers), organicBuyers1h: num(s1.numOrganicBuyers),
    tx1h: num(s1.numBuys) != null ? (s1.numBuys || 0) + (s1.numSells || 0) : null, tx5m: num(s5.numBuys) != null ? (s5.numBuys || 0) + (s5.numSells || 0) : null,
    organicScore: num(t.organicScore), topHoldersPct: num(a.topHoldersPercentage), devMints: num(a.devMints),
    mintDisabled: a.mintAuthorityDisabled ?? null, freezeDisabled: a.freezeAuthorityDisabled ?? null,
  };
}

// Score out of 100. Each criterion gives points up to its weight; a criterion whose data is missing
// is left out and the score is rescaled on what is available (and says so).
export function score(t) {
  const parts = [];
  const add = (key, label, max, value, detail) => parts.push({ key, label, max, points: value == null ? null : Math.round(clamp(value) * max * 10) / 10, detail });

  const hg = t.holderChange1h != null ? Math.max(t.holderChange1h, (t.holderChange6h || 0) / 3) : t.holderChange6h != null ? t.holderChange6h / 3 : null;
  add('holders_growth', 'Croissance des holders', 20, hg == null ? null : hg <= 0 ? 0 : Math.log10(1 + hg) / Math.log10(201), hg == null ? null : `${hg >= 0 ? '+' : ''}${hg.toFixed(1)} % sur 1 h`);

  const vol = t.volume1h, bp = vol ? t.buyVolume1h / vol : null;
  const vm = t.volumeChange1h == null && bp == null ? null : (t.volumeChange1h > 0 ? clamp(Math.log10(1 + t.volumeChange1h) / Math.log10(301)) : 0) * (8 / 15) + (bp == null ? 0 : clamp((bp - 0.45) / 0.2)) * (7 / 15);
  add('volume', 'Volume en hausse et pression acheteuse', 15, vm, vol == null ? null : `${t.volumeChange1h != null ? `${t.volumeChange1h >= 0 ? '+' : ''}${t.volumeChange1h.toFixed(0)} % · ` : ''}${bp != null ? `${(bp * 100).toFixed(0)} % d'achats` : ''}`);

  const act = t.traders1h == null ? null : logScale(t.traders1h, 10, 2000) * (8 / 15) + (t.organicScore == null ? 0 : clamp(t.organicScore / 100)) * (7 / 15);
  add('activity', 'Activité réelle des wallets', 15, act, t.traders1h == null ? null : `${t.traders1h} traders sur 1 h${t.organicScore != null ? ` · activité organique ${t.organicScore.toFixed(0)}/100` : ''}`);

  add('liquidity', 'Liquidité', 15, t.liquidity == null ? null : logScale(t.liquidity, 5000, 250000), t.liquidity == null ? null : `${Math.round(t.liquidity).toLocaleString('fr-FR')} $`);

  const auth = (t.mintDisabled === true ? 3 : 0) + (t.freezeDisabled === true ? 3 : 0);
  const dist = t.topHoldersPct == null ? null : (clamp((60 - t.topHoldersPct) / 45) * 14 + auth) / 20;
  add('distribution', 'Répartition et concentration', 20, dist, t.topHoldersPct == null ? null : `principaux holders : ${t.topHoldersPct.toFixed(1)} %${t.mintDisabled === false ? ' · mint active' : ''}${t.freezeDisabled === false ? ' · freeze active' : ''}`);

  add('holders', 'Nombre de holders', 5, t.holders == null ? null : logScale(t.holders, 100, 10000), t.holders == null ? null : `${t.holders.toLocaleString('fr-FR')} holders`);
  add('smart', 'Smart Wallets parmi les premiers acheteurs', 10, t.smartEarly == null ? null : t.smartEarly / 3,
    t.smartEarly == null ? 'premiers acheteurs de ce token pas encore analysés (page Smart Wallets)' : `${t.smartEarly} Smart Wallet${t.smartEarly > 1 ? 's' : ''} (score ≥ 60) parmi ${t.earlyCount} premiers acheteurs analysés`);

  const avail = parts.filter((p) => p.points != null);
  const max = avail.reduce((a, p) => a + p.max, 0), got = avail.reduce((a, p) => a + p.points, 0);
  return { score: max >= 50 ? Math.round((got / max) * 100) : null, basis: max, parts };
}

export function flags(t) {
  const f = [];
  if (t.mintDisabled === false) f.push({ lvl: 'high', text: 'Autorité de mint active' });
  if (t.freezeDisabled === false) f.push({ lvl: 'high', text: 'Autorité de freeze active' });
  if (t.topHoldersPct != null && t.topHoldersPct >= 40) f.push({ lvl: 'high', text: `Concentration : ${t.topHoldersPct.toFixed(0)} % chez les principaux holders` });
  if (t.devMints != null && t.devMints >= 10) f.push({ lvl: 'mid', text: `Le créateur a lancé ${t.devMints} tokens` });
  if (t.volume1h && t.sellVolume1h / t.volume1h > 0.6) f.push({ lvl: 'mid', text: 'Ventes majoritaires sur 1 h' });
  if (t.organicScore != null && t.organicScore < 20) f.push({ lvl: 'mid', text: 'Activité surtout non organique (bots)' });
  if (t.holderChange1h != null && t.holderChange1h < -5) f.push({ lvl: 'mid', text: 'Le nombre de holders baisse' });
  return f;
}

const BOARD_TTL = 120000;
const SOURCES = [['recent', 'Nouveaux'], ['toptrending/5m?limit=100', 'Tendance 5 min'], ['toptrending/1h?limit=100', 'Tendance 1 h'], ['toptrending/6h?limit=100', 'Tendance 6 h'], ['toptraded/1h?limit=100', 'Plus échangés 1 h'], ['toptraded/6h?limit=100', 'Plus échangés 6 h']];

export async function universe(P) {
  const cached = await cacheGet('board:v1');
  if (cached && Date.now() - cached.at < BOARD_TTL) return { ...cached, cached: true };
  const now = Date.now();
  // three at a time, one retry: Jupiter's public API refuses bursts
  const get = async ([path]) => { for (let i = 0; i < 2; i++) { try { const d = await P.jupiter(path); return Array.isArray(d) ? d : []; } catch { await new Promise((r) => setTimeout(r, 700)); } } return null; };
  const res = [...await Promise.all(SOURCES.slice(0, 3).map(get)), ...await Promise.all(SOURCES.slice(3).map(get))];
  if (res.every((r) => r === null)) {
    if (cached) return { ...cached, cached: true, stale: true };
    throw new ApiError('PROVIDER_UNAVAILABLE', 'Jupiter ne répond pas : classement indisponible pour le moment.', 503);
  }
  const raw = new Map();
  res.forEach((list) => { for (const t of list || []) if (t && t.id && !raw.has(t.id)) raw.set(t.id, t); });
  const recent = (res[0] || []).map((t) => t.id);

  // remember the tokens seen at birth for 48 h and refresh the 100 newest that are no longer in Jupiter's lists
  const news = (res[0] || []).map((t) => ['ZADD', 'mf:tok:seen', 'NX', Date.parse((t.firstPool && t.firstPool.createdAt) || t.createdAt || '') || now, t.id]);
  const pipe = await redisPipeline([...news, ['ZREMRANGEBYSCORE', 'mf:tok:seen', '-inf', now - 48 * 3600000], ['ZREVRANGE', 'mf:tok:seen', 0, 149], ['ZCARD', 'mf:tok:seen']]);
  let tracked = 0;
  if (pipe) {
    const ids = (pipe[pipe.length - 2] || []).filter((id) => !raw.has(id)).slice(0, 100);
    tracked = pipe[pipe.length - 1] || 0;
    if (ids.length) { try { const more = await P.jupiterTokens(ids); for (const t of Object.values(more)) if (t && t.id) raw.set(t.id, t); } catch { /* keep what we have */ } }
  }
  const tokens = [...raw.values()].map((t) => normalize(t, now));
  const out = { at: now, tokens, recent, tracked, sources: SOURCES.map(([, label], i) => ({ label, ok: res[i] !== null, count: (res[i] || []).length })) };
  await cacheSet('board:v1', out);
  return out;
}

export async function board(P, { maxAgeH = 168, minLiq = 5000, minHolders = 100 } = {}) {
  const u = await universe(P);
  const now = Date.now();
  const age = (t) => (t.createdAt ? (now - t.createdAt) / 3600000 : null);
  const kept = u.tokens.filter((t) => { const a = age(t); return a != null && a <= maxAgeH && (t.liquidity || 0) >= minLiq && (t.holders || 0) >= minHolders && (t.traders1h || 0) >= 20; });
  // Smart Wallets among early buyers: only for tokens whose early buyers were analyzed (Smart Wallets page)
  if (kept.length) {
    const r = await redisPipeline([['ZRANGEBYSCORE', 'mf:sw:rank', 60, '+inf'], ...kept.map((t) => ['GET', `mf:tok:early:${t.mint}`])]);
    if (r) {
      const smart = new Set(r[0] || []);
      kept.forEach((t, i) => { let l = null; try { l = r[i + 1] ? JSON.parse(r[i + 1]) : null; } catch { l = null; } if (l) { t.earlyCount = l.length; t.smartEarly = l.filter((a) => smart.has(a)).length; } });
    }
  }
  const ranked = kept.map((t) => ({ ...t, ageH: age(t), ...score(t), flags: flags(t) })).filter((t) => t.score != null).sort((a, b) => b.score - a.score).slice(0, 60);
  const recentSet = new Set(u.recent);
  const fresh = u.tokens.filter((t) => recentSet.has(t.mint) || (age(t) != null && age(t) <= 1)).map((t) => ({ ...t, ageH: age(t), flags: flags(t) })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 40);
  return {
    at: u.at, cached: !!u.cached, stale: !!u.stale, refreshEvery: BOARD_TTL / 1000, heliusCredits: 0,
    scanned: u.tokens.length, retained: kept.length, tracked: u.tracked, sources: u.sources,
    filters: { maxAgeH, minLiq, minHolders, minTraders1h: 20 },
    tokens: ranked, fresh,
    note: 'Données de marché fournies par Jupiter (estimées, non vérifiées on-chain). Le score mesure un intérêt analytique, pas une probabilité de gain.',
  };
}
