// Wallet age from the most recent signatures: exact under 1 000 signatures, otherwise only an upper bound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ages } from '../lib/core.js';

const A = 'FvcsG5uYHsGszUsmoWeEumiMXpB7jJ9EEUAGB72XktSi', B = 'FsH5oYaDZrXmQnMq8UrDe92k464T34bqiWHR7L2VnG2Z', C = '9AhKqLR67hwapvG8SA2JFXaCshXc9nALJjpKaHZrsbkw';
const sigs = (n, oldest) => Array.from({ length: n }, (_, i) => ({ signature: 's' + i, blockTime: oldest + (n - 1 - i) * 10 }));
const P = (map) => ({ hasHelius: true, rpc: async (m, [a]) => { assert.equal(m, 'getSignaturesForAddress'); if (map[a] instanceof Error) throw map[a]; return map[a]; } });

test('fewer than 1 000 signatures: the oldest one is the exact first transaction', async () => {
  const r = await ages(P({ [A]: sigs(37, 1_800_000_000) }), [A]);
  assert.deepEqual(r.ages[A], { exact: true, time: 1_800_000_000, sig: 's36', count: 37, last: 1_800_000_360 });
});
test('1 000 signatures: only an upper bound, never presented as the birth date', async () => {
  const r = await ages(P({ [B]: sigs(1000, 1_700_000_000) }), [B]);
  assert.equal(r.ages[B].exact, false);
  assert.equal(r.ages[B].before, 1_700_000_000);
  assert.equal(r.ages[B].time, undefined);
});
test('errors and missing key give no age', async () => {
  const r = await ages(P({ [C]: new Error('boom') }), [C, 'not-an-address']);
  assert.deepEqual(r.ages[C], { error: 'boom' });
  assert.equal(Object.keys(r.ages).length, 1);
  const n = await ages({ hasHelius: false }, [C]);
  assert.equal(n.method, 'unavailable');
  assert.deepEqual(n.ages, {});
});
