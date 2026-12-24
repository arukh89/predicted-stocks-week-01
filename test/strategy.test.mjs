import assert from 'node:assert';
import { scoreSymbol, targetWeights, regimeFor, mppmGamma10, slotFor, splitQty } from '../node/strategy.mjs';

function bars(start, step, n = 40) {
  return Array.from({ length: n }, (_, i) => {
    const c = start + step * i;
    return { minute: 570 + i * 5, open: c, high: c * 1.001, low: c * 0.999, close: c, volume: 1000 };
  });
}
// Rising name scores positive; falling name scores below it.
const up = scoreSymbol('AAPL', bars(100, 0.2), 0.01);
const down = scoreSymbol('MSFT', bars(100, -0.2), 0.01);
assert.ok(up.score > 0 && up.score > down.score, 'momentum ordering');
// Too few bars -> null.
assert.equal(scoreSymbol('AAPL', bars(100, 0.1, 3), 0), null);
// Regime: strong tape sizes up, weak tape sizes down, profit lock caps.
const strong = regimeFor({ spy: { trend: 0.002, dayReturn: 0.005 },
  qqq: { trend: 0.002, dayReturn: 0.005 }, breadth: 0.8, sessionReturn: 0, drawdown: 0 });
const weak = regimeFor({ spy: { trend: -0.002, dayReturn: -0.006 },
  qqq: { trend: -0.002, dayReturn: -0.006 }, breadth: 0.2, sessionReturn: 0, drawdown: 0 });
assert.ok(strong.gross === 1.95 && weak.gross <= 0.2, 'all-in regime ladder');
const green = regimeFor({ spy: { trend: 0, dayReturn: 0.001 },
  qqq: { trend: 0, dayReturn: 0.001 }, breadth: 0.5, sessionReturn: 0, drawdown: 0 });
assert.equal(green.gross, 1.95, 'green tape all-in gross');
const locked = regimeFor({ spy: { trend: 0.002, dayReturn: 0.005 },
  qqq: { trend: 0.002, dayReturn: 0.005 }, breadth: 0.8, sessionReturn: 0.05, drawdown: 0 });
assert.ok(locked.gross <= 0.7, 'profit lock cap');
const halted = regimeFor({ spy: null, qqq: null, breadth: 0.5, sessionReturn: -0.04, drawdown: 0.04 });
assert.equal(halted.gross, 0, 'drawdown halt');
// Weights respect gross and per-name cap; at most one semi.
const scored = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'AMD', 'META', 'GOOGL']
  .map((s, i) => scoreSymbol(s, bars(100, 0.3 - i * 0.02), 0.005));
const w = targetWeights(scored, strong);
const total = [...w.values()].reduce((a, b) => a + b, 0);
assert.ok(total <= strong.gross + 1e-9, 'gross cap');
assert.ok([...w.values()].every((x) => x <= 0.65 + 1e-9), 'name cap');
assert.ok([...w.keys()].filter((s) => ['NVDA', 'AMD', 'AVGO'].includes(s)).length <= 1, 'semi cap');
// Leveraged ETFs lead the basket, at most three, SOXL counts as the semi.
const levScored = ['SPY', 'QQQ', 'TQQQ', 'UPRO', 'SPXL', 'TECL', 'SOXL', 'NVDA', 'AAPL']
  .map((s, i) => scoreSymbol(s, bars(100, 0.3 - i * 0.01), 0.005));
const lw = targetWeights(levScored, green);
const levNames = [...lw.keys()].filter((s) => ['TQQQ', 'UPRO', 'SPXL', 'TECL', 'SOXL', 'QLD', 'SSO'].includes(s));
assert.ok(levNames.length === 3, 'three leveraged names lead');
assert.ok(!lw.has('NVDA') || !lw.has('SOXL'), 'SOXL/NVDA semi exclusivity');
assert.ok([...lw.values()].reduce((a, b) => a + b, 0) > 1.9, 'all-in gross near 1.95');
// MPPM: steady small gains beat one big gain + one loss at gamma=10.
assert.ok(mppmGamma10([0.002, 0.002, 0.002, 0.002, 0.002]) >
          mppmGamma10([0.02, -0.01, 0, 0, 0]), 'gamma10 steadiness');
assert.ok(mppmGamma10([0.001, 0.001]) > 0 && mppmGamma10([-0.001, -0.001]) < 0, 'mppm sign');
// Slots: entry/midday/trim/flatten, early close Dec 24, none off-schedule.
assert.equal(slotFor('2026-12-23', 605), 'entry');
assert.equal(slotFor('2026-12-23', 815), 'midday');
assert.equal(slotFor('2026-12-23', 950), 'trim');
assert.equal(slotFor('2026-12-30', 950), 'flatten');
assert.equal(slotFor('2026-12-24', 770), 'trim');
assert.equal(slotFor('2026-12-24', 815), null);
assert.equal(slotFor('2026-12-23', 700), null);
assert.equal(slotFor('2026-12-24', 640), 'entry', 'entry retry window');
// Venue size cap: chunks stay under 24% of equity and sum to the quantity.
const chunks = splitQty(1000, 100, 100000);
assert.ok(chunks.length === 5 && chunks.every((c) => c * 100 <= 24000 + 1e-9), 'chunk cap');
assert.ok(Math.abs(chunks.reduce((a, b) => a + b, 0) - 1000) < 1e-9, 'chunk sum');
assert.deepEqual(splitQty(10, 100, 100000), [10], 'small order unchunked');
console.log('all strategy tests passed');
