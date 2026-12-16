// Cache for confirmed transactions (they never change once finalized).
// Memory by default (lost when the server instance stops). If UPSTASH_REDIS_REST_URL and
// UPSTASH_REDIS_REST_TOKEN are set, transactions are also kept in Redis: a persistent index
// shared by every server instance, so the same history is not fetched twice.
const mem = new Map();
const MAX = 5000;
let redis = null;

export function configureCache(env = {}) {
  redis = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
    ? { url: env.UPSTASH_REDIS_REST_URL.replace(/\/$/, ''), token: env.UPSTASH_REDIS_REST_TOKEN, fetch: env.fetch || globalThis.fetch }
    : null;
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
