// Single entry point for /api/<op>. Validates input, applies a per-IP rate limit, maps errors to plain messages.
import { makeProviders, ApiError } from './rpc.js';
import { configureCache, usageAdd } from './cache.js';
import * as core from './core.js';
import * as live from './live.js';
import { compare, devLinks, launches, pathTrace, pastLaunches, walletMints, fpBatch, masters, maxScan, upChain, createdBy, downChain, launchBuyers, fundersOf } from './devlinks.js';

const hits = new Map();
function rateLimited(ip, max) {
  const now = Date.now(), win = 60_000;
  const h = (hits.get(ip) || []).filter((t) => now - t < win);
  h.push(now); hits.set(ip, h);
  if (hits.size > 5000) hits.clear();
  return h.length > max;
}

const str = (v) => (Array.isArray(v) ? v[0] : v) || '';
const clampInt = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

export async function route(op, query, env, ip = 'local', ctx = {}) {
  configureCache(env);
  const P = makeProviders(env);
  if (op !== 'status' && op !== 'hook' && rateLimited(ip, Number(env.RATE_LIMIT_PER_MIN || 120))) throw new ApiError('TOO_MANY', 'Trop de requêtes en une minute. Patientez quelques secondes.', 429);
  const q = (k) => str(query[k]).trim();
  try { return await dispatch(op, q, P, env, ctx); }
  finally { try { await usageAdd(op, P.meter.credits, P.meter.calls); } catch { /* metering never breaks a request */ } }
}

async function dispatch(op, q, P, env, ctx) {
  const headers = ctx.headers || {};
  switch (op) {
    case 'status': return await core.status(P, env);
    case 'detect': return core.detect(P, q('q'));
    case 'token': return core.token(P, q('mint'));
    case 'wallet': return core.wallet(P, q('address'));
    case 'origin': return core.origin(P, q('address'), { before: q('before') || undefined, pages: clampInt(q('pages'), 1, 10, 4) });
    case 'history': return core.history(P, q('address'), { before: q('before') || undefined, limit: clampInt(q('limit'), 1, 100, 50) });
    case 'parse': {
      const sigs = q('sigs').split(',').map((s) => s.trim()).filter(core.isSignature).slice(0, 60);
      if (!sigs.length) throw new ApiError('INVALID', 'Aucune signature valide.', 400);
      const focus = q('focus');
      return core.parseMany(P, sigs, core.isAddress(focus) ? focus : undefined);
    }
    case 'tokens': {
      const mints = q('mints').split(',').map((s) => s.trim()).filter(core.isAddress).slice(0, 100);
      const t = await core.tokenMeta(P, mints);
      for (const v of Object.values(t)) delete v.jup;
      return { tokens: t };
    }
    case 'hook': if (ctx.method !== 'POST') throw new ApiError('METHOD', 'POST uniquement.', 405); return live.receive(env, headers, ctx.body);
    case 'ltdiag': return live.diag(env, headers);
    case 'ltfeed': return live.feed(P, env);
    case 'ltsync': return live.sync(env, headers, ctx.host);
    case 'ltfav': return live.setList(env, headers, 'fav', q('address'), q('on') !== '0');
    case 'ltblack': return live.setList(env, headers, 'black', q('address'), q('on') !== '0');
    case 'ltcfg': return live.setCfg(env, headers, { minSol: q('minSol'), bigSol: q('bigSol') });
    case 'usage': return core.usage(P, env);
    case 'first': return core.firstTxs(P, q('address'), clampInt(q('limit'), 10, 100, 40));
    case 'firstfund': return core.firstFunding(P, q('address'));
    case 'compare': return compare(P, q('a'), q('b'));
    case 'devlinks': return devLinks(P, q('mint'));
    case 'pastlaunches': return pastLaunches(P, q('source'), { cursor: q('cursor') || null, pages: clampInt(q('pages'), 1, 5, 3), max: clampInt(q('max'), 1, 30, 20) });
    case 'wmints': return walletMints(P, q('address'), { pages: clampInt(q('pages'), 1, 10, 5), cursor: q('cursor') || null });
    case 'fpbatch': return fpBatch(P, q('mints').split(',').map((x) => x.trim()));
    case 'masters': return masters(P, q('source'), q('mint'), clampInt(q('pages'), 1, 10, 3));
    case 'maxscan': return maxScan(P, q('master'), q('source') || null, q('items').split(',').map((x) => { const [mint, t] = x.split(':'); return { mint, t: Number(t) || null }; }));
    case 'upchain': return upChain(P, q('address'));
    case 'downchain': return downChain(P, q('addresses').split(',').map((x) => x.trim()));
    case 'lbuyers': return launchBuyers(P, q('mints').split(',').map((x) => x.trim()), clampInt(q('window'), 1, 60, 10));
    case 'fundersof': return fundersOf(P, q('addresses').split(',').map((x) => x.trim()));
    case 'createdby': return createdBy(P, q('addresses').split(',').map((x) => x.trim()));
    case 'pathtrace': return pathTrace(P, q('w'));
    case 'launches': return launches(P, q('source'), { pages: clampInt(q('pages'), 1, 5, 2), offset: clampInt(q('offset'), 0, 1000, 0), count: clampInt(q('count'), 1, 24, 16), hint: Number(q('hint')) || null });
    case 'ages': return core.ages(P, q('addresses').split(',').map((x) => x.trim()));
    case 'kinds': return { kinds: await core.accountKinds(P, q('addresses').split(',').map((s) => s.trim())) };
    case 'watch': return core.watch(P, q('address'), q('until') || undefined);
    default: throw new ApiError('NOT_FOUND', 'Opération inconnue.', 404);
  }
}

export async function handle(op, query, env, ip, ctx) {
  try {
    const data = await route(op, query, env, ip, ctx);
    return { status: 200, body: { ok: true, data } };
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError('INTERNAL', 'Erreur interne pendant l\'analyse.', 500, String(e && e.stack || e));
    return { status: err.status || 500, body: { ok: false, error: { code: err.code, message: err.message } } };
  }
}
