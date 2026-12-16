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
