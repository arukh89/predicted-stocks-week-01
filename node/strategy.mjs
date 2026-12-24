// Cakra Week Equities — pure strategy math for predicted-stocks-week-01.
// Five NYSE splits, MPPM(gamma=10). Session 1 (23 Dec) ran a diversified
// quality basket at gross 0.75 and finished +0.36% — but the paid cutoff
// after one split already sat at +2.10%, set by leveraged-ETF books running
// ~196% notional in 2x/3x funds. Owner decision 24 Dec: chase the paid
// zone or finish at zero; later that day, all-in high risk. From session 2
// the basket therefore leads with leveraged index ETFs (TQQQ/UPRO/SPXL/
// TECL/SOXL 3x, QLD/SSO 2x), five names at gross 1.95 on any green tape
// (the venue buying-power ceiling is ~2.0x equity; 1.95 leaves an
// execution buffer), still rebalancing only at
// scheduled slots, locking half of a big session gain, trimming to half
// overnight, and flattening on the final session. Red tape stays
// defensive: leveraged size is never added into a falling index.

export const UNIVERSE = [
  'SPY', 'QQQ', 'IWM', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META',
  'NVDA', 'AVGO', 'AMD', 'TSLA', 'JPM', 'LLY', 'COST', 'NFLX',
  'TQQQ', 'UPRO', 'SPXL', 'TECL', 'SOXL', 'QLD', 'SSO',
];
export const SEMIS = new Set(['NVDA', 'AVGO', 'AMD', 'SOXL']);
export const LEVERAGED = new Set(['TQQQ', 'UPRO', 'SPXL', 'TECL', 'SOXL', 'QLD', 'SSO']);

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
  // Leveraged index ETFs lead the basket (owner chase decision 24 Dec);
  // at most three of them, at most one semi-linked name, then the best
  // plain names fill the remaining slots.
  const ordered = [
    ...eligible.filter((s) => LEVERAGED.has(s.symbol)),
    ...eligible.filter((s) => !LEVERAGED.has(s.symbol)),
  ];
  const basket = [];
  let semiCount = 0;
  let leveragedCount = 0;
  for (const s of ordered) {
    if (SEMIS.has(s.symbol) && semiCount >= 1) continue;
    if (LEVERAGED.has(s.symbol) && leveragedCount >= 3) continue;
    basket.push(s);
    if (SEMIS.has(s.symbol)) semiCount += 1;
    if (LEVERAGED.has(s.symbol)) leveragedCount += 1;
    if (basket.length >= regime.basketSize) break;
  }
  const weights = new Map();
  if (!basket.length || regime.gross <= 0) return weights;
  // Square-root inverse vol: plain inverse vol would starve the 3x funds
  // (their realized vol is ~3x the index) and undo the chase sizing.
  const inv = basket.map((s) => 1 / Math.sqrt(Math.max(0.0004, s.vol)));
  const invSum = inv.reduce((a, b) => a + b, 0);
  basket.forEach((s, i) => {
    weights.set(s.symbol, Math.min(regime.maxName, regime.gross * (inv[i] / invSum)));
  });
  return weights;
}

// Gross ladder (owner all-in decision 24 Dec 20:28 WIB, superseding the
// 1.3/1.5 chase ladder from earlier that day): any green tape sizes the
// five-name leveraged-led basket at gross 1.95, the practical venue
// ceiling; red tape stays defensive and never adds leveraged size into a
// falling index. Profit/drawdown caps are rescaled to all-in moves:
// lock half of a +2.4% session, quarter at +4%; cut at -1.6% session,
// halt at 3.2% drawdown.
export function regimeFor({ spy, qqq, breadth, sessionReturn, drawdown }) {
  const indexTrend = ((spy?.trend ?? 0) + (qqq?.trend ?? 0)) / 2;
  const indexDay = ((spy?.dayReturn ?? 0) + (qqq?.dayReturn ?? 0)) / 2;
  let gross = 0.55;
  if (indexDay > 0) gross = 1.95;
  else if (indexDay < -0.004 || breadth < 0.3) gross = 0.18;
  else if (indexDay < 0 || indexTrend < -0.001) gross = 0.38;
  if (sessionReturn >= 0.04) gross = Math.min(gross, 0.7);
  else if (sessionReturn >= 0.024) gross = Math.min(gross, 1.0);
  if (drawdown >= 0.032) gross = 0;
  else if (drawdown >= 0.016) gross = Math.min(gross, 0.9);
  else if (drawdown >= 0.008) gross = Math.min(gross, 1.4);
  return { gross, basketSize: 5, maxName: 0.65, indexDay, indexTrend };
}

export function mppmGamma10(splitReturns, periodsPerYear = 252) {
  if (!splitReturns.length) return 0;
  const mean = splitReturns.reduce((a, r) => a + Math.pow(1 + r, -9), 0) / splitReturns.length;
  return (periodsPerYear / -9) * Math.log(mean);
}

// The venue refuses any single order above 25% of equity (learned live
// 24 Dec: the all-in entry sells filled, every buy above the cap was
// refused and the account sat flat). Split a quantity into chunks whose
// notional stays under 24% of equity so gross 1.95 targets can fill.
export function splitQty(qty, price, equity, capFraction = 0.24) {
  if (!(qty > 0) || !(price > 0) || !(equity > 0)) return [];
  const maxQty = (capFraction * equity) / price;
  const chunks = [];
  let remaining = qty;
  while (remaining > maxQty) { chunks.push(maxQty); remaining -= maxQty; }
  if (remaining > 0) chunks.push(remaining);
  return chunks;
}

// Scheduled action slots in ET minutes. Orders happen only here, or on an
// emergency/profit-lock trigger — never on a plain monitor tick or restart.
// The entry window runs to 11:15 ET so a failed entry (venue refusal,
// restart) can retry on a later tick the same session; the slot still
// runs at most once per session.
export function slotFor(date, minutes) {
  const early = date === '2026-12-24';
  const final = date === '2026-12-30';
  const close = early ? 780 : 960; // 13:00 / 16:00 ET
  if (minutes >= 600 && minutes < 675) return 'entry';          // 10:00-11:15
  if (!early && minutes >= 810 && minutes < 825) return 'midday'; // 13:30
  if (minutes >= close - 15 && minutes < close - 2) return final ? 'flatten' : 'trim';
  return null;
}
