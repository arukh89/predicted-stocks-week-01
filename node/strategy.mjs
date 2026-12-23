// Cakra Week Equities — pure strategy math for predicted-stocks-week-01.
// Five NYSE splits, MPPM(gamma=10): a negative split costs far more than a
// big positive split earns, so the desk sizes a diversified quality basket,
// rebalances rarely, locks half of session profit, trims to half overnight,
// and flattens on the final session. Lessons carried from the 24h race:
// churn (107 fills) burned realized PnL, all-in after a catalyst round-
// tripped, and restart rebalances were pure cost. This version trades at
// scheduled slots only; a monitor tick never rebalances by itself.

export const UNIVERSE = [
  'SPY', 'QQQ', 'IWM', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META',
  'NVDA', 'AVGO', 'AMD', 'TSLA', 'JPM', 'LLY', 'COST', 'NFLX',
];
export const SEMIS = new Set(['NVDA', 'AVGO', 'AMD']);

export function ema(values, period) {
  if (!values.length) return null;
  const k = 2 / (period + 1);
  let out = values[0];
  for (let i = 1; i < values.length; i++) out = values[i] * k + out * (1 - k);
  return out;
}

export function vwap(bars) {
  let pv = 0, vol = 0;
  for (const b of bars) {
    pv += ((b.high + b.low + b.close) / 3) * (b.volume || 0);
    vol += b.volume || 0;
  }
  return vol > 0 ? pv / vol : null;
}

export function realizedVol(closes) {
  if (closes.length < 3) return 0.01;
  const rets = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length;
  return Math.max(0.0005, Math.sqrt(variance));
}

export function scoreSymbol(symbol, bars, spyDayReturn) {
  const clean = bars.filter((b) => Number.isFinite(b.close) && b.close > 0);
  if (clean.length < 6) return null;
  const closes = clean.map((b) => b.close);
  const last = closes[closes.length - 1];
  const open = clean[0].open > 0 ? clean[0].open : closes[0];
  const dayReturn = last / open - 1;
  const fast = ema(closes.slice(-18), 9);
  const slow = ema(closes.slice(-42), 21);
  const trend = fast && slow ? fast / slow - 1 : 0;
  const vw = vwap(clean);
  const vwapGap = vw ? last / vw - 1 : 0;
  const lookback = closes[Math.max(0, closes.length - 13)];
  const momentumHour = lookback > 0 ? last / lookback - 1 : 0;
  const vol = realizedVol(closes.slice(-25));
  const relative = dayReturn - (spyDayReturn ?? 0);
  // Sustained relative strength over one spike. Semis carry a small penalty
  // this week: the Dec 22 export-control selloff showed headline beta that
  // a gamma=10 book does not need to concentrate in.
  const semiPenalty = SEMIS.has(symbol) ? 0.0015 : 0;
  const score =
    2.0 * dayReturn + 1.8 * relative + 1.4 * vwapGap +
    2.0 * trend + 0.8 * momentumHour - semiPenalty;
  return { symbol, last, dayReturn, trend, vwapGap, momentumHour, relative, vol, score };
}

export function targetWeights(scored, regime) {
  const ranked = [...scored].filter(Boolean).sort((a, b) => b.score - a.score);
  const eligible = ranked.filter(
    (s) => s.score > 0 && s.dayReturn > -0.004 && s.vwapGap > -0.002,
  );
  const basket = [];
  let semiCount = 0;
  for (const s of eligible) {
    if (SEMIS.has(s.symbol) && semiCount >= 1) continue;
    basket.push(s);
    if (SEMIS.has(s.symbol)) semiCount += 1;
    if (basket.length >= regime.basketSize) break;
  }
  const weights = new Map();
  if (!basket.length || regime.gross <= 0) return weights;
  const inv = basket.map((s) => 1 / Math.max(0.0004, s.vol));
  const invSum = inv.reduce((a, b) => a + b, 0);
  basket.forEach((s, i) => {
    weights.set(s.symbol, Math.min(regime.maxName, regime.gross * (inv[i] / invSum)));
  });
  return weights;
}

// Gross ladder (revised after Dec 22 tape review): moderate by default. Holiday-week flow (pension/CTA buying,
// short covering) argues long participation; hawkish Fed + PCE risk argues
// against full size. Profit and drawdown ladders both step gross down hard.
export function regimeFor({ spy, qqq, breadth, sessionReturn, drawdown }) {
  const indexTrend = ((spy?.trend ?? 0) + (qqq?.trend ?? 0)) / 2;
  const indexDay = ((spy?.dayReturn ?? 0) + (qqq?.dayReturn ?? 0)) / 2;
  let gross = 0.55;
  // Owner decision 23 Dec: aggressive basket after a good PCE print.
  // Strong tape (green indexes, breadth, trend) sizes to the top of the
  // planned range and a step above it; weak tape stays defensive below.
  if (indexDay > 0.004 && indexTrend > 0.001 && breadth >= 0.7) gross = 0.9;
  // Owner override 23 Dec 18:25 WIB: good PCE + green tape at any size
  // sizes the entry basket at 0.75; thin green no longer drops to 0.55.
  // The tape is the PCE reaction the bot can see; red tape stays defensive.
  else if (indexDay > 0) gross = 0.75;
  else if (indexDay < -0.004 || breadth < 0.3) gross = 0.18;
  else if (indexDay < 0 || indexTrend < -0.001) gross = 0.38;
  if (sessionReturn >= 0.007) gross = Math.min(gross, 0.2);
  else if (sessionReturn >= 0.0035) gross = Math.min(gross, 0.35);
  if (drawdown >= 0.006) gross = 0;
  else if (drawdown >= 0.0035) gross = Math.min(gross, 0.22);
  else if (drawdown >= 0.002) gross = Math.min(gross, 0.4);
  return { gross, basketSize: 6, maxName: 0.16, indexDay, indexTrend };
}

export function mppmGamma10(splitReturns, periodsPerYear = 252) {
  if (!splitReturns.length) return 0;
  const mean = splitReturns.reduce((a, r) => a + Math.pow(1 + r, -9), 0) / splitReturns.length;
  return (periodsPerYear / -9) * Math.log(mean);
}

// Scheduled action slots in ET minutes. Orders happen only here, or on an
// emergency/profit-lock trigger — never on a plain monitor tick or restart.
export function slotFor(date, minutes) {
  const early = date === '2026-12-24';
  const final = date === '2026-12-30';
  const close = early ? 780 : 960; // 13:00 / 16:00 ET
  if (minutes >= 600 && minutes < 615) return 'entry';          // 10:00
  if (!early && minutes >= 810 && minutes < 825) return 'midday'; // 13:30
  if (minutes >= close - 15 && minutes < close - 2) return final ? 'flatten' : 'trim';
  return null;
}
