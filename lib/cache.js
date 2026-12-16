// Cache for confirmed transactions (they never change once finalized).
// Memory by default (lost when the server instance stops). If UPSTASH_REDIS_REST_URL and
// UPSTASH_REDIS_REST_TOKEN are set, transactions are also kept in Redis: a persistent index
// shared by every server instance, so the same history is not fetched twice.
const mem = new Map();
const MAX = 5000;
let redis = null;

// Accepts the plain Upstash names, and the names the Vercel Upstash integration creates
// (KV_REST_API_URL / KV_REST_API_TOKEN, possibly with a prefix such as MEMEFORENSIC_).
// The read-only token is never used: the cache needs to write.
export function redisConfig(env = {}) {
  const pick = (exact, suffix) => env[exact] || Object.entries(env).find(([k, v]) => v && k.endsWith(suffix) && !k.includes('READ_ONLY'))?.[1] || null;
  const url = pick('UPSTASH_REDIS_REST_URL', 'KV_REST_API_URL');
  const token = pick('UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_TOKEN');
  return url && token && /^https:\/\//.test(url) ? { url: url.replace(/\/$/, ''), token } : null;
}

export function configureCache(env = {}) {
  const c = redisConfig(env);
  redis = c ? { ...c, fetch: env.fetch || globalThis.fetch } : null;
}

// Real round trip to Redis, used by /api/status so "connected" means connected.
export async function cachePing() {
  if (!redis) return null;
  try {
    const r = await redis.fetch(`${redis.url}/ping`, { headers: { authorization: `Bearer ${redis.token}` } });
    const j = await r.json().catch(() => ({}));
    return r.ok && j.result === 'PONG';
  } catch { return false; }
}

export async function cacheGet(key) {
  if (mem.has(key)) return mem.get(key);
  if (!redis) return null;
  try {
    const r = await redis.fetch(`${redis.url}/get/${encodeURIComponent('mf:' + key)}`, { headers: { authorization: `Bearer ${redis.token}` } });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j || j.result == null) return null;
    const v = JSON.parse(j.result);
    memSet(key, v);
    return v;
  } catch { return null; }
}

export async function cacheSet(key, value) {
  memSet(key, value);
  if (!redis) return;
  try {
    await redis.fetch(`${redis.url}/set/${encodeURIComponent('mf:' + key)}?EX=2592000`, { method: 'POST', headers: { authorization: `Bearer ${redis.token}` }, body: JSON.stringify(value) });
  } catch { /* the cache is an optimisation: a failure never breaks an analysis */ }
}

function memSet(key, value) {
  if (mem.size >= MAX) mem.delete(mem.keys().next().value);
  mem.set(key, value);
}

// Memory only: for data that is cheap to fetch again and too large to keep in Redis.
export function cacheSetLocal(key, value) { memSet(key, value); }

// ---------- small Redis layer (Upstash REST pipeline) ----------
export async function redisPipeline(cmds) {
  if (!redis || !cmds.length) return null;
  try {
    const r = await redis.fetch(`${redis.url}/pipeline`, { method: 'POST', headers: { authorization: `Bearer ${redis.token}`, 'content-type': 'application/json' }, body: JSON.stringify(cmds) });
    if (!r.ok) return null;
    return (await r.json()).map((x) => x.result);
  } catch { return null; }
}

// ---------- Helius credit usage, per feature and per day ----------
// mf:usage:YYYY-MM  hash  "<feature>|c" credits, "<feature>|n" calls      (kept 400 days)
// mf:usage:d:YYYY-MM-DD  hash  "c" credits, "n" calls                     (kept 45 days)
const memUsage = new Map();
const monthOf = (d = new Date()) => d.toISOString().slice(0, 7);
const dayOf = (d = new Date()) => d.toISOString().slice(0, 10);

export async function usageAdd(feature, credits, calls) {
  if (!calls) return;
  const m = monthOf(), d = dayOf();
  const mem = memUsage.get(m) || {}; mem[`${feature}|c`] = (mem[`${feature}|c`] || 0) + credits; mem[`${feature}|n`] = (mem[`${feature}|n`] || 0) + calls; memUsage.set(m, mem);
  await redisPipeline([
    ['HINCRBY', `mf:usage:${m}`, `${feature}|c`, credits], ['HINCRBY', `mf:usage:${m}`, `${feature}|n`, calls], ['EXPIRE', `mf:usage:${m}`, 34560000],
    ['HINCRBY', `mf:usage:d:${d}`, 'c', credits], ['HINCRBY', `mf:usage:d:${d}`, 'n', calls], ['EXPIRE', `mf:usage:d:${d}`, 3888000],
  ]);
}

export async function usageRead() {
  const m = monthOf();
  const days = Array.from({ length: 14 }, (_, i) => dayOf(new Date(Date.now() - (13 - i) * 86400000)));
  const res = await redisPipeline([['HGETALL', `mf:usage:${m}`], ...days.map((d) => ['HGETALL', `mf:usage:d:${d}`])]);
  const toObj = (a) => { const o = {}; for (let i = 0; a && i + 1 < a.length; i += 2) o[a[i]] = Number(a[i + 1]); return o; };
  const month = res ? toObj(res[0]) : (memUsage.get(m) || {});
  const features = {};
  for (const [k, v] of Object.entries(month)) { const [f, t] = k.split('|'); features[f] = features[f] || { credits: 0, calls: 0 }; features[f][t === 'c' ? 'credits' : 'calls'] = v; }
  return { month: m, persistent: !!res, features, days: res ? days.map((d, i) => ({ day: d, credits: toObj(res[i + 1]).c || 0, calls: toObj(res[i + 1]).n || 0 })) : [] };
}

export async function usageToday() {
  const r = await redisPipeline([['HGET', `mf:usage:d:${dayOf()}`, 'c']]);
  return r ? Number(r[0] || 0) : null;
}
