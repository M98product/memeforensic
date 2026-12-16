// Decoder tests. The fixture keeps the exact structure of a real Pump.fun creation transaction
// (n7TVWBFe…3eCJySC, 16 Dec 2026) where the creator wraps 3.5 SOL in a temporary wSOL account,
// swaps it, then closes the account. That SOL must not be counted as sent to another wallet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTx } from '../lib/parse.js';
import { classify, isAddress, isSignature } from '../lib/core.js';

const CREATOR = 'FvcsG5uYHsGszUsmoWeEumiMXpB7jJ9EEUAGB72XktSi';
const MINT = 'Cxbk1LTZFgyVKUrtksXB2h42xb7h3aUKZT3qShnnpump';
const TMP_WSOL = 'AorvUJynmFPgV1UTDxWz84y81kNzrwaU1dASaGoEgMhH';
const POOL_WSOL = '4ct7br2vTPzfdmY3S5HLtTxcGSBfn6pnw98hsS6v359A';
const CURVE = '4RYJoZHGg1ZgMFArWZhiXmMWRzgjR4SMXsHpr79JFGEA';
const CURVE_ATA = '3387dfFDb1bw41Bn2kyftxfurVshKjeWwUWpxJMh3qNc';
const CREATOR_ATA = 'AkeokaxyuA1ySgG9WQMid324YTgDZu43oXZ5zZMScbP1';
const WSOL = 'So11111111111111111111111111111111111111112';
const T22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const TK = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const SYS = '11111111111111111111111111111111';
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const sys = (type, info) => ({ parsed: { type, info }, program: 'system', programId: SYS });
const spl = (type, info, pid = TK) => ({ parsed: { type, info }, program: 'spl-token', programId: pid });
const ui = (amount, decimals) => ({ amount: String(amount), decimals, uiAmountString: String(amount / 10 ** decimals) });

const keys = [CREATOR, MINT, CURVE, CURVE_ATA, CREATOR_ATA, TMP_WSOL, POOL_WSOL, SYS, PUMP, T22, TK];
const fixture = {
  blockTime: 1797446380, slot: 482307147, version: 1,
  transaction: {
    signatures: ['n7TVWBFensHzGND26BhG2vp2Xzte1QdpJcuebaRcPzkVEFZHRjS4mvpEmbxZM3av6zSTEEQNe4Eheq3g3eCJySC'],
    message: {
      accountKeys: keys.map((k, i) => ({ pubkey: k, signer: i < 2, writable: i < 7 })),
      instructions: [
        { programId: PUMP, accounts: [MINT, CURVE], data: 'x' },
        { programId: 'J7pourVwqP1VtRNBiFNqbdGxwkx7ta2LHAURURRRJqmd', accounts: [CREATOR], data: 'x' },
        sys('transfer', { source: CREATOR, destination: 'nozz1yoi1nyjy9Yr4HphDWe9NoJzx1acG25RBYpKhhx', lamports: 36400000 }),
      ],
    },
  },
  meta: {
    err: null, fee: 10000,
    preBalances: [10663045185, 0, 0, 0, 0, 0, 76756630660234, 1, 1, 1, 1],
    postBalances: [7118879610, 1279775, 860050, 767350, 767350, 0, 76760130660234, 1, 1, 1, 1],
    preTokenBalances: [{ accountIndex: 6, mint: WSOL, owner: '3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv', uiTokenAmount: ui(76756519730635, 9) }],
    postTokenBalances: [
      { accountIndex: 3, mint: MINT, owner: CURVE, uiTokenAmount: ui(942499661951472, 6) },
      { accountIndex: 4, mint: MINT, owner: CREATOR, uiTokenAmount: ui(57500338048528, 6) },
      { accountIndex: 6, mint: WSOL, owner: '3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv', uiTokenAmount: ui(76760019730635, 9) },
    ],
    innerInstructions: [
      { index: 0, instructions: [
        sys('createAccount', { source: CREATOR, newAccount: MINT, owner: T22, lamports: 932150 }),
        spl('initializeMint2', { mint: MINT, decimals: 6, mintAuthority: 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM' }, T22),
        spl('initializeAccount3', { account: CURVE_ATA, mint: MINT, owner: CURVE }, T22),
        spl('mintTo', { account: CURVE_ATA, mint: MINT, amount: '1000000000000000', mintAuthority: 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM' }, T22),
        spl('setAuthority', { mint: MINT, authorityType: 'mintTokens', authority: 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM', newAuthority: null }, T22),
      ] },
      { index: 1, instructions: [
        sys('createAccountWithSeed', { base: CREATOR, source: CREATOR, newAccount: TMP_WSOL, owner: TK, lamports: 754475 }),
        spl('initializeAccount3', { account: TMP_WSOL, mint: WSOL, owner: CREATOR }),
        sys('transfer', { source: CREATOR, destination: TMP_WSOL, lamports: 3500000000 }),
        spl('syncNative', { account: TMP_WSOL }),
        spl('transferChecked', { authority: CREATOR, source: TMP_WSOL, destination: POOL_WSOL, mint: WSOL, tokenAmount: ui(3500000000, 9) }),
        spl('transferChecked', { authority: CURVE, source: CURVE_ATA, destination: CREATOR_ATA, mint: MINT, tokenAmount: ui(57500338048528, 6) }, T22),
        spl('closeAccount', { account: TMP_WSOL, destination: CREATOR, owner: CREATOR }),
      ] },
    ],
  },
};

test('creation is detected with its initialiser', () => {
  const t = parseTx(fixture, MINT);
  assert.equal(t.feePayer, CREATOR);
  assert.deepEqual(t.createdMints.map((c) => c.mint), [MINT]);
  assert.equal(t.createdMints[0].mintAuthority, 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM');
  assert.equal(t.launchpad, 'Pump.fun');
  assert.equal(t.type, 'Création de token');
  assert.equal(t.authorityChanges[0].type, 'mintTokens');
});

test('wrapping SOL into an own temporary wSOL account is not a transfer to another wallet', () => {
  const t = parseTx(fixture, CREATOR);
  assert.ok(!t.transfers.some((x) => x.to === TMP_WSOL), 'temporary wSOL account must not appear as a recipient');
  const wsolOut = t.transfers.find((x) => x.asset === 'SOL' && x.wrapped && x.from === CREATOR);
  assert.ok(wsolOut, 'the swap leg is attributed to the creator');
  assert.notEqual(wsolOut.to, TMP_WSOL);
});

test('token transfers are attributed to account owners, not token accounts', () => {
  const t = parseTx(fixture, CREATOR);
  const buy = t.transfers.find((x) => x.asset === MINT && x.kind === 'transfer');
  assert.equal(buy.from, CURVE);
  assert.equal(buy.to, CREATOR);
  assert.equal(buy.amount, 57500338.048528);
  assert.equal(t.tokenChanges[CREATOR][MINT], 57500338.048528);
});

test('plain SOL transfer to another address is kept', () => {
  const t = parseTx(fixture, CREATOR);
  const tip = t.transfers.find((x) => x.to === 'nozz1yoi1nyjy9Yr4HphDWe9NoJzx1acG25RBYpKhhx');
  assert.equal(tip.amount, 0.0364);
  assert.equal(tip.from, CREATOR);
});

test('input detection', () => {
  assert.equal(classify(MINT).kind, 'address');
  assert.equal(classify(fixture.transaction.signatures[0]).kind, 'signature');
  assert.equal(classify('0x742d35Cc6634C0532925a3b844Bc454e4438f44e').kind, 'evm');
  assert.equal(classify('not an address').kind, 'invalid');
  assert.ok(isAddress('11111111111111111111111111111111'));
  assert.ok(!isAddress('0OIl'));
  assert.ok(isSignature(fixture.transaction.signatures[0]));
});

test('Redis config: plain names, Vercel integration names with a prefix, never the read-only token', async () => {
  const { redisConfig } = await import('../lib/cache.js');
  assert.deepEqual(redisConfig({ UPSTASH_REDIS_REST_URL: 'https://a.upstash.io', UPSTASH_REDIS_REST_TOKEN: 't1' }), { url: 'https://a.upstash.io', token: 't1' });
  assert.deepEqual(redisConfig({ MEMEFORENSIC_KV_REST_API_READ_ONLY_TOKEN: 'ro', MEMEFORENSIC_KV_REST_API_TOKEN: 'rw', MEMEFORENSIC_KV_REST_API_URL: 'https://b.upstash.io/', MEMEFORENSIC_KV_URL: 'rediss://x' }), { url: 'https://b.upstash.io', token: 'rw' });
  assert.equal(redisConfig({ MEMEFORENSIC_KV_URL: 'rediss://x' }), null);
});

// ---------- first funding (Helius chronological history), with a fake provider: no network ----------
const W1 = '7YfcXmJCuHGwsj5xD6w9DM2R3gC9JLHf9Np7ApE8gqKG';
const FUNDER = 'FsH5oYaDZrXmQnMq8UrDe92k464T34bqiWHR7L2VnG2Z';
const DUSTER = '5QxHMi9Tr85aKBbd6njtraBycAjAgrYKnBLhybNq4RRT';
const solTx = (sig, from, to, lamports, time) => ({
  blockTime: time, slot: time, transaction: { signatures: [sig], message: { accountKeys: [{ pubkey: from, signer: true }, { pubkey: to }, { pubkey: SYS }], instructions: [sys('transfer', { source: from, destination: to, lamports })] } },
  meta: { err: null, fee: 5000, preBalances: [10e9, 0, 1], postBalances: [10e9 - lamports - 5000, lamports, 1], preTokenBalances: [], postTokenBalances: [], innerInstructions: [] },
});
function fakeProvider(pages) {
  const calls = [];
  return { calls, hasHelius: true, rpc: async (method, params) => {
    calls.push(method);
    if (method === 'getTransactionsForAddress') { const p = pages.shift() || { data: [], paginationToken: null }; return p; }
    if (method === 'getSignaturesForAddress') return [];
    throw new Error('unexpected ' + method);
  } };
}

test('first funding: dust is skipped, the first real SOL inflow is kept, result is cached', async () => {
  const { firstFunding } = await import('../lib/core.js');
  const sig1 = '2'.repeat(87), sig2 = '3'.repeat(87);
  const P = fakeProvider([{ data: [solTx(sig1, DUSTER, W1, 1000, 100), solTx(sig2, FUNDER, W1, 3e9, 200)], paginationToken: null }]);
  const r = await firstFunding(P, W1);
  assert.equal(r.method, 'helius-asc');
  assert.equal(r.funding.from, FUNDER);
  assert.equal(r.funding.amount, 3);
  assert.equal(r.funding.asset, 'SOL');
  assert.equal(r.funding.sig, sig2);
  assert.equal(r.funding.kind, 'Transfert de SOL');
  assert.equal(r.firstTx.sig, sig1);
  assert.equal(r.complete, true);
  assert.equal(r.verified, true);
  const again = await firstFunding(P, W1);
  assert.equal(again.cached, true);
  assert.equal(P.calls.filter((m) => m === 'getTransactionsForAddress').length, 1, 'no second download');
});

test('first funding: nothing found is reported as such, never invented', async () => {
  const { firstFunding } = await import('../lib/core.js');
  const W2 = 'C3p8ZUcG4qGSzQXoYVW2WqNfMSDhiPr9ynqbP7twowb9';
  const P = fakeProvider([{ data: [solTx('4'.repeat(87), W2, FUNDER, 1e9, 100)], paginationToken: 'x:1' }, { data: [], paginationToken: null }]);
  const r = await firstFunding(P, W2);
  assert.equal(r.funding, null);
  assert.match(r.note, /Aucune entrée/);
  assert.equal(P.calls.filter((m) => m === 'getTransactionsForAddress').length, 2, 'reads 25, then 75 more, then stops');
});

test('first funding: without Helius the method says it is unavailable', async () => {
  const { firstFunding } = await import('../lib/core.js');
  const r = await firstFunding({ hasHelius: false, rpc: async () => { throw new Error('no'); } }, 'D9p31UAq3J4hpqVmTwvzvbjDkdLWnfqmD9Gh1bXEVFuo');
  assert.equal(r.method, 'unavailable');
});

// ---------- credits and batched history ----------
test('credit cost follows the Helius price list', async () => {
  const { creditCost } = await import('../lib/rpc.js');
  assert.equal(creditCost('getAccountInfo', [], {}), 1);
  assert.equal(creditCost('getAssetBatch', {}, []), 10);
  assert.equal(creditCost('getTransactionsForAddress', ['a', { transactionDetails: 'full' }], { data: new Array(25) }), 10);
  assert.equal(creditCost('getTransactionsForAddress', ['a', { transactionDetails: 'full' }], { data: new Array(250) }), 30);
  assert.equal(creditCost('getTransactionsForAddress', ['a', { transactionDetails: 'signatures' }], { data: new Array(1000) }), 10);
});

test('history: one Helius call per page, pagination token as cursor, standard method without Helius', async () => {
  const { history } = await import('../lib/core.js');
  const calls = [];
  const P = { hasHelius: true, concurrency: 2, rpc: async (m, p) => { calls.push([m, p[1] && p[1].paginationToken]); if (m === 'getTransactionsForAddress') return { data: [solTx('5'.repeat(87), FUNDER, W1, 2e9, 300)], paginationToken: p[1].paginationToken ? null : '900:1' }; throw new Error('unexpected ' + m); } };
  const a = await history(P, W1, { limit: 100 });
  assert.equal(a.via, 'helius'); assert.equal(a.items.length, 1); assert.equal(a.cursor, '900:1'); assert.equal(a.done, false);
  const b = await history(P, W1, { before: a.cursor, limit: 100 });
  assert.equal(b.done, true);
  assert.deepEqual(calls, [['getTransactionsForAddress', undefined], ['getTransactionsForAddress', '900:1']]);
  await assert.rejects(() => history({ hasHelius: false, rpc: async () => [] }, W1, { before: '900:1' }));
});

// ---------- live tracking ----------
test('webhook transaction → alerts: buy, sell, large transfer; unwatched wallets and failed transactions ignored', async () => {
  const { alertsFromTx, hookSecret } = await import('../lib/live.js');
  const Wt = 'WatchedWallet', O = 'Other', M = 'MintX';
  const tb = (user, mint, amt, dec = 6) => ({ userAccount: user, mint, rawTokenAmount: { tokenAmount: String(amt), decimals: dec } });
  const watched = new Set([Wt]);
  const buy = alertsFromTx({ signature: 's1', timestamp: 10, accountData: [{ account: Wt, nativeBalanceChange: -2000000000, tokenBalanceChanges: [] }, { account: 'ata', nativeBalanceChange: 0, tokenBalanceChanges: [tb(Wt, M, 5000000)] }, { account: O, nativeBalanceChange: 5, tokenBalanceChanges: [tb(O, M, -5000000)] }] }, watched);
  assert.equal(buy.length, 1); assert.equal(buy[0].kind, 'buy'); assert.equal(buy[0].sol, 2); assert.equal(buy[0].qty, 5); assert.equal(buy[0].price, 0.4);
  const sell = alertsFromTx({ signature: 's2', accountData: [{ account: Wt, nativeBalanceChange: -5000, tokenBalanceChanges: [] }, { account: 'a', tokenBalanceChanges: [tb(Wt, M, -5000000), tb(Wt, 'So11111111111111111111111111111111111111112', 3000000000, 9)] }] }, watched);
  assert.equal(sell[0].kind, 'sell'); assert.ok(Math.abs(sell[0].sol - 2.999995) < 1e-9);
  assert.equal(alertsFromTx({ signature: 's3', accountData: [{ account: Wt, nativeBalanceChange: -25e9, tokenBalanceChanges: [] }] }, watched)[0].kind, 'out');
  assert.equal(alertsFromTx({ signature: 's4', accountData: [{ account: Wt, nativeBalanceChange: -1e9, tokenBalanceChanges: [] }] }, watched).length, 0, 'small transfer: no alert');
  assert.equal(alertsFromTx({ signature: 's5', transactionError: {}, accountData: [{ account: Wt, nativeBalanceChange: -25e9 }] }, watched).length, 0);
  assert.equal(alertsFromTx({ signature: 's6', accountData: [{ account: O, nativeBalanceChange: -25e9 }] }, watched).length, 0);
  const multi = alertsFromTx({ signature: 's7', accountData: [{ account: Wt, nativeBalanceChange: -1e9, tokenBalanceChanges: [tb(Wt, M, 5000000), tb(Wt, 'MintY', 1)] }] }, watched);
  assert.equal(multi.length, 2); assert.equal(multi[0].multi, 2); assert.equal(multi[0].price, null, 'price per token unknown: not invented');
  assert.equal(hookSecret({ HELIUS_API_KEY: 'k' }).length, 64); assert.equal(hookSecret({ WEBHOOK_SECRET: 'x' }), 'x');
});
