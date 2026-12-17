// Data providers. One place to change where the data comes from.
// Order: Helius (if HELIUS_API_KEY) → SOLANA_RPC_URL (any Solana RPC) → public mainnet RPC.
// Keys only live here, on the server; the browser never sees them.

export class ApiError extends Error {
  constructor(code, message, status = 502, detail) { super(message); this.code = code; this.status = status; this.detail = detail; }
}

// Free public endpoints, tried in this order when no key is configured. The official endpoint
// refuses getTransaction from many networks, so PublicNode comes first.
const PUBLIC_RPCS = [
  { name: 'RPC public PublicNode', url: 'https://solana-rpc.publicnode.com', public: true },
  { name: 'RPC public Solana', url: 'https://api.mainnet-beta.solana.com', public: true },
];
// Helius credit cost of one successful call, from the published price list (docs/billing/credits):
// standard RPC 1 · DAS 10 · getProgramAccounts 10 · getTransactionsForAddress 10 per 100 full
// transactions returned (10 minimum), 10 flat for signatures only.
const TEN = new Set(['getAsset', 'getAssetBatch', 'searchAssets', 'getTokenAccounts', 'getAssetsByOwner', 'getProgramAccounts']);
export function creditCost(method, params, result) {
  if (method === 'getTransactionsForAddress') {
    const full = params && params[1] && params[1].transactionDetails === 'full';
    const n = result && Array.isArray(result.data) ? result.data.length : Array.isArray(result) ? result.length : 0;
    return full ? Math.max(10, Math.ceil(n / 100) * 10) : 10;
  }
  return TEN.has(method) ? 10 : 1;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeProviders(env = {}) {
  const endpoints = [];
  if (env.HELIUS_API_KEY) endpoints.push({ name: 'Helius', url: `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(env.HELIUS_API_KEY)}`, helius: true });
  if (env.SOLANA_RPC_URL) endpoints.push({ name: 'RPC personnalisé', url: env.SOLANA_RPC_URL });
  if (!endpoints.length || env.DISABLE_PUBLIC_RPC !== '1') endpoints.push(...PUBLIC_RPCS);
  const fetchImpl = env.fetch || globalThis.fetch;
  const timeoutMs = Number(env.RPC_TIMEOUT_MS || 20000);
  let idSeq = 0;
  const used = new Set();
  const meter = { credits: 0, calls: 0 }; // Helius credits spent by this request

  async function post(url, body) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      return await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    } finally { clearTimeout(t); }
  }

  // JSON-RPC call with retry on rate limits and fallback to the next provider on network failure.
  async function rpc(method, params = [], { only } = {}) {
    let last, gated = false;
    const list = only ? endpoints.filter(only) : endpoints;
    if (!list.length) throw new ApiError('NOT_CONFIGURED', 'Aucun fournisseur ne prend en charge cette requête.', 501);
    for (const ep of list) {
      for (let attempt = 0; attempt < 5; attempt++) {
        let res;
        try { res = await post(ep.url, { jsonrpc: '2.0', id: ++idSeq, method, params }); }
        catch (e) { last = new ApiError('RPC_UNAVAILABLE', `${ep.name} ne répond pas.`, 503, String(e && e.message || e)); break; }
        if (res.status === 429) { last = new ApiError('RATE_LIMITED', `${ep.name} limite le nombre de requêtes.`, 429); if (attempt >= (ep.helius ? 4 : 1)) break; await sleep((ep.helius ? 700 * 2 ** attempt : 500) + Math.random() * 300); continue; }
        if (res.status === 401 || res.status === 403) { gated = true; last = new ApiError('RPC_FORBIDDEN', `${ep.name} refuse la requête (clé absente, invalide ou méthode non autorisée).`, 502); break; }
        if (!res.ok) { last = new ApiError('RPC_UNAVAILABLE', `${ep.name} a renvoyé une erreur HTTP ${res.status}.`, 503); if (res.status >= 500) { await sleep(400); continue; } break; }
        let j; try { j = await res.json(); } catch { last = new ApiError('RPC_UNAVAILABLE', `${ep.name} a renvoyé une réponse illisible.`, 503); break; }
        if (j.error) {
          const msg = String(j.error.message || '');
          // a newer transaction format than we asked for: ask again with the version the node names
          const ver = j.error.code === -32015 && msg.match(/version \((\d+)\)/);
          if (ver && params[1] && typeof params[1] === 'object' && Number(ver[1]) > (params[1].maxSupportedTransactionVersion ?? -1) && Number(ver[1]) < 10) {
            params = [params[0], { ...params[1], maxSupportedTransactionVersion: Number(ver[1]) }, ...params.slice(2)];
            continue;
          }
          // -32005/-32429 node behind or rate limit; -32010/-32601 method excluded on this node
          if (j.error.code === -32429 || j.error.code === -32005 && /rate/i.test(msg) || /rate limit|too many/i.test(msg)) { last = new ApiError('RATE_LIMITED', `${ep.name} limite le nombre de requêtes.`, 429); if (attempt >= (ep.helius ? 4 : 1)) break; await sleep(ep.helius ? 700 * 2 ** attempt : 600); continue; }
          if (/personal token|request blocked|not available for anonymous|api key/i.test(msg)) { gated = true; last = new ApiError('RPC_FORBIDDEN', `${ep.name} réserve cette requête aux comptes avec clé.`, 502, msg); break; }
          if (j.error.code === -32010 || j.error.code === -32601 || /excluded|not available|disabled|not supported/i.test(msg)) { last = new ApiError('METHOD_BLOCKED', `${ep.name} n'autorise pas cette requête (${method}).`, 501, msg); break; }
          if (j.error.code === -32602) throw new ApiError('BAD_REQUEST', 'Paramètres invalides pour la blockchain.', 400, msg);
          last = new ApiError('RPC_ERROR', `${ep.name} : ${msg.slice(0, 160)}`, 502, msg); break;
        }
        used.add(ep.name);
        if (ep.helius) { meter.calls++; meter.credits += creditCost(method, params, j.result); }
        return j.result;
      }
    }
    if (gated && list.every((e) => e.public)) throw new ApiError('NEEDS_KEY', `Donnée non disponible avec les RPC publics gratuits (${method}). Ajoutez une clé HELIUS_API_KEY sur le serveur pour l'obtenir.`, 501);
    throw last || new ApiError('RPC_UNAVAILABLE', 'Aucun fournisseur Solana disponible.', 503);
  }

  async function getJson(url, label) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: ctl.signal });
      if (r.status === 429) throw new ApiError('RATE_LIMITED', `${label} limite le nombre de requêtes.`, 429);
      if (!r.ok) throw new ApiError('PROVIDER_ERROR', `${label} a renvoyé une erreur HTTP ${r.status}.`, 502);
      used.add(label);
      return await r.json();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError('PROVIDER_UNAVAILABLE', `${label} ne répond pas.`, 503, String(e && e.message || e));
    } finally { clearTimeout(t); }
  }

  // Jupiter token data (public, no key): name, symbol, holder count, audit flags.
  async function jupiterTokens(mints) {
    const out = {};
    for (let i = 0; i < mints.length; i += 50) {
      const chunk = mints.slice(i, i + 50);
      const base = env.JUPITER_API_KEY ? 'https://api.jup.ag' : 'https://lite-api.jup.ag';
      const url = `${base}/tokens/v2/search?query=${chunk.join(',')}`;
      const data = await getJson(url, 'Jupiter');
      for (const t of Array.isArray(data) ? data : []) if (t && t.id) out[t.id] = t;
    }
    return out;
  }

  // Jupiter market data (public, 0 Helius credit): recent / trending / traded tokens with holders, liquidity, volumes.
  const jupiter = (path) => getJson(`${env.JUPITER_API_KEY ? 'https://api.jup.ag' : 'https://lite-api.jup.ag'}/tokens/v2/${path}`, 'Jupiter');

  const hasHelius = endpoints.some((e) => e.helius);
  const onlyPublic = endpoints.every((e) => e.public);
  return {
    rpc, jupiterTokens, jupiter, endpoints, hasHelius, onlyPublic, meter,
    concurrency: hasHelius || env.SOLANA_RPC_URL ? Number(env.RPC_CONCURRENCY || 8) : Number(env.RPC_CONCURRENCY || 3),
    usedProviders: () => [...used],
  };
}

// Run fn over items with a fixed number of requests in flight.
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; try { out[k] = { ok: true, value: await fn(items[k], k) }; } catch (e) { out[k] = { ok: false, error: e }; } }
  });
  await Promise.all(workers);
  return out;
}
