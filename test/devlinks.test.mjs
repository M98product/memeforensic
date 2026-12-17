// Dev-to-dev links, on the real traces of two tokens launched by the same developer
// (EUKFw1…pump, 6 Dec 2026, and 7jGdRE…pump, 15 Nov 2026), and on two unrelated launches.
import test from 'node:test';
import assert from 'node:assert/strict';
import { signals, patternOf } from '../lib/devlinks.js';

const hopsA = [0.060468736, 0.015118434, 0.015119684, 0.015120934, 0.060488736, 0.030245118, 0.030250118, 0.030255118]
  .map((amount, i) => ({ wallet: 'a' + i, funder: 'a' + (i + 1), amount, asset: 'SOL', time: 1796581574 - i * 2, sig: 'sa' + i }));
const hopsB = [0.050433648, 0.012609662, 0.012610912, 0.012612162, 0.050453648, 0.025227574, 0.025232574, 0.025237574]
  .map((amount, i) => ({ wallet: 'b' + i, funder: 'b' + (i + 1), amount, asset: 'SOL', time: 1794765884 - i * 2, sig: 'sb' + i }));
const SRC = '5C6MNuDSR2NFvCS7L9oEpY7UDq1Q2RxetdDXT4ojuP2g', DST = '21wG4F3ZR8gwGC47CkpD6ySBUgH9AABtYMBWFiYdTTgv';
const fp = (dev, hops, src, dst, extra = {}) => ({
  v: 2, dev, hops: [...hops, { wallet: hops[hops.length - 1].funder, funder: src, amount: 0.6, asset: 'SOL', fromSource: true, sig: 'src' + dev }],
  hopCount: hops.length, pattern: patternOf(hops), creationSig: 'c' + dev,
  source: { addr: src, sig: 'src' + dev, activity: { perDay: 18 } },
  cashout: dst ? [{ to: dst, amount: dev === 'A' ? 8.7941 : 13.9255, sig: 'out' + dev, activity: { perDay: 220 } }] : [], ...extra,
});

test('same camouflage pattern despite different amounts', () => {
  assert.equal(patternOf(hopsA), '1|0.25|0.25|0.25|1|0.5|0.5|0.5');
  assert.equal(patternOf(hopsB), patternOf(hopsA));
  assert.equal(patternOf(hopsA.slice(0, 2)), null);
});

test('the two launches of the same dev are linked by source, destination and pattern', () => {
  const r = signals(fp('A', hopsA, SRC, DST), fp('B', hopsB, SRC, DST));
  assert.deepEqual(r.signals.map((s) => s.k).sort(), ['dst', 'pat', 'src']);
  assert.ok(r.score >= 80, `score ${r.score}`);
  // a very active destination counts less than a quiet one
  assert.equal(r.signals.find((s) => s.k === 'dst').w, 0.35);
});

test('unrelated launches: no shared trace, no link', () => {
  const other = fp('C', hopsA.map((h) => ({ ...h, funder: 'c' + h.funder, amount: h.amount * (1 + (h.wallet.length % 3)) })), 'OtherSource1111111111111111111111111111111', null);
  other.pattern = '1|0.4|0.9';
  const r = signals(fp('A', hopsA, SRC, DST), other);
  assert.equal(r.score, 0);
  assert.equal(r.signals.length, 0);
});

test('a shared exchange is nearly ignored, same dev wallet is certain', () => {
  const a = fp('A', hopsA, SRC, null, { cashout: [{ to: 'EX', kind: 'exchange', label: 'Binance', amount: 5, sig: 'x' }] });
  const b = fp('B', hopsB, 'OtherSource1111111111111111111111111111111', null, { cashout: [{ to: 'EX', kind: 'exchange', label: 'Binance', amount: 3, sig: 'y' }], pattern: null });
  assert.equal(signals(a, b).score, 10);
  assert.equal(signals(a, { ...a, mint: 'z' }).score, 100);
});
