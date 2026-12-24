// Cakra Week Equities — live bot for predicted-stocks-week-01.
// Runs on the entrant's own machine against https://api.predicted.gg.
// Market data: Yahoo Finance 5-minute bars (the venue serves no quotes).
// Every race order is tagged mf1.<commit8>.<n> with a persistent counter.
//
// Anti-churn design (the 24h race lesson): orders only at scheduled slots
// (10:00 entry, 13:30 midday, pre-close trim/flatten ET) or on emergency /
// profit-lock triggers. A restart or monitor tick never rebalances: slot
// keys persist in the state file, so a slot runs at most once per session.
// Env: CT_API_KEY, RACE_COMMIT8, optional PREDICTED_API_URL, STATE_FILE,
//      POLL_SEC (default 300), DRY_RUN=1, ONCE=1.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { UNIVERSE, scoreSymbol, targetWeights, regimeFor, slotFor, splitQty } from './strategy.mjs';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY;
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const STATE_FILE = process.env.STATE_FILE || './cakra-week-state.json';
const POLL_SEC = Math.max(60, Number(process.env.POLL_SEC || 300));
const DRY = process.env.DRY_RUN === '1';
if (!KEY) throw new Error('CT_API_KEY required');
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');

const state = existsSync(STATE_FILE)
  ? JSON.parse(readFileSync(STATE_FILE, 'utf8'))
  : { seq: 0, sessionKey: null, sessionStartEquity: null, peakEquity: null,
      slotsDone: {}, lockedHalf: null, lockedQuarter: null, cutHalf: null, halted: null };
function saveState() { writeFileSync(STATE_FILE, JSON.stringify(state, null, 1)); }

async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { accept: 'application/json', 'content-type': 'application/json',
      authorization: `Bearer ${KEY}`, 'user-agent': 'Mozilla/5.0', ...(init.headers || {}) },
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

function etParts(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  });
  const p = Object.fromEntries(fmt.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute), weekday: p.weekday };
}

async function yahooBars(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}` +
    '?interval=5m&range=2d&includePrePost=true';
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`yahoo ${symbol} HTTP ${res.status}`);
  const doc = await res.json();
  const r = doc.chart.result[0];
  const q = r.indicators.quote[0];
  const today = etParts().date;
  const bars = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    if (q.close[i] == null) continue;
    const d = etParts(new Date(r.timestamp[i] * 1000));
    if (d.date !== today) continue;
    bars.push({ minute: d.minutes, open: q.open[i], high: q.high[i] ?? q.close[i],
      low: q.low[i] ?? q.close[i], close: q.close[i], volume: q.volume[i] || 0 });
  }
  return bars;
}

async function placeOrder(order) {
  state.seq += 1;
  const body = { client_order_id: `mf1.${COMMIT8}.${state.seq}`,
    asset_class: 'stock', time_in_force: 'day', ...order };
  saveState();
  if (DRY) { console.log('DRY', JSON.stringify(body)); return body; }
  const accepted = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
  console.log(new Date().toISOString(), body.side, body.symbol, body.qty,
    '@limit', body.limit_price, 'id', body.client_order_id,
    'status', accepted.order?.status || 'accepted');
  return accepted;
}

async function sellFraction(positions, priceOf, fraction, label, equity) {
  for (const [symbol, p] of positions) {
    const price = priceOf(symbol);
    if (!price || p.qty <= 0) continue;
    const qty = p.qty * fraction;
    if (qty * price < 300) continue;
    console.log(label, symbol, 'sell', (fraction * 100).toFixed(0) + '%');
    for (const chunk of splitQty(qty, price, equity)) {
      await placeOrder({ symbol, side: 'sell', type: 'limit', qty: chunk.toFixed(6),
        limit_price: (price * 0.9975).toFixed(2), extended_hours: false });
    }
  }
}

async function tick() {
  const { date, minutes, weekday } = etParts();
  const account = await api('/v1/account');
  const equity = Number(account.equity);
  const posDoc = await api('/v1/positions');
  const positions = new Map((posDoc.items || [])
    .filter((p) => p.asset_class === 'stock')
    .map((p) => [p.symbol, { qty: Number(p.qty), avg: Number(p.avg_cost),
      mark: p.mark_price ? Number(p.mark_price) : null }]));

  if (state.sessionKey !== date) {
    state.sessionKey = date;
    state.sessionStartEquity = equity;
    state.peakEquity = equity;
    state.lockedHalf = null; state.lockedQuarter = null;
    state.cutHalf = null; state.halted = null;
    saveState();
  }
  state.peakEquity = Math.max(state.peakEquity || equity, equity);
  const sessionReturn = equity / state.sessionStartEquity - 1;
  const drawdown = 1 - equity / state.peakEquity;
  const slot = slotFor(date, minutes);
  console.log(new Date().toISOString(), date, 'min', minutes, 'slot', slot || '-',
    'equity', equity.toFixed(2), 'session', (sessionReturn * 100).toFixed(3) + '%',
    'dd', (drawdown * 100).toFixed(3) + '%',
    'positions', [...positions.keys()].join(',') || 'none', 'seq', state.seq);

  const regular = minutes >= 570 && minutes < (date === '2026-12-24' ? 780 : 960);
  if (!regular || weekday === 'Sat' || weekday === 'Sun') return;
  if (state.halted === date) return;

  const barsBySymbol = new Map();
  for (const s of UNIVERSE) {
    try { barsBySymbol.set(s, await yahooBars(s)); }
    catch (e) { console.warn('feed', s, e.message); }
  }
  const spyBars = barsBySymbol.get('SPY') || [];
  const lastBarMinute = spyBars.length ? spyBars[spyBars.length - 1].minute : null;
  const stale = lastBarMinute === null || minutes - lastBarMinute > 20;
  const spyScore = scoreSymbol('SPY', spyBars, 0);
  const scored = UNIVERSE.map((s) =>
    scoreSymbol(s, barsBySymbol.get(s) || [], spyScore?.dayReturn ?? 0)).filter(Boolean);
  const priceOf = (s) => scored.find((x) => x.symbol === s)?.last ?? positions.get(s)?.mark ?? null;

  // Emergency / profit-lock triggers run on any tick, once per session each.
  // Thresholds rescaled 24 Dec for the all-in leveraged book (gross 1.95):
  // a small lock would fire on the first leveraged move and cap the chase
  // it exists for; the cut/halt still bound a falling-index session.
  if (drawdown >= 0.032 && positions.size) {
    console.log('EMERGENCY flat: drawdown', (drawdown * 100).toFixed(3) + '%');
    await sellFraction(positions, priceOf, 1, 'emergency', equity);
    state.halted = date; saveState(); return;
  }
  if (sessionReturn <= -0.016 && state.cutHalf !== date && positions.size) {
    await sellFraction(positions, priceOf, 0.5, 'cut-half', equity);
    state.cutHalf = date; saveState(); return;
  }
  if (sessionReturn >= 0.04 && state.lockedQuarter !== date && positions.size) {
    await sellFraction(positions, priceOf, 0.75, 'lock-to-quarter', equity);
    state.lockedQuarter = date; state.lockedHalf = date; saveState(); return;
  }
  if (sessionReturn >= 0.024 && state.lockedHalf !== date && positions.size) {
    await sellFraction(positions, priceOf, 0.5, 'lock-half', equity);
    state.lockedHalf = date; saveState(); return;
  }

  if (!slot) return;
  const slotKey = `${date}:${slot}`;
  if (state.slotsDone[slotKey]) return;
  if (stale && slot !== 'flatten' && slot !== 'trim') {
    console.warn('stale feed at', slot, '- holding, slot not consumed');
    return;
  }
  state.slotsDone[slotKey] = new Date().toISOString();
  saveState();

  if (slot === 'flatten') { await sellFraction(positions, priceOf, 1, 'final-flatten', equity); return; }
  if (slot === 'trim') { await sellFraction(positions, priceOf, 0.5, 'overnight-trim', equity); return; }

  const breadth = scored.length
    ? scored.filter((s) => s.dayReturn > 0).length / scored.length : 0;
  const regime = regimeFor({ spy: spyScore, qqq: scored.find((s) => s.symbol === 'QQQ'),
    breadth, sessionReturn, drawdown });
  const targets = targetWeights(scored, regime);
  console.log(slot, 'gross', regime.gross.toFixed(2), 'breadth', breadth.toFixed(2),
    'targets', [...targets.entries()].map(([s, w]) => `${s}:${(w * 100).toFixed(1)}%`).join(' ') || 'flat');

  // One order per name per slot, only for gaps above 1.5% of equity.
  const symbols = new Set([...positions.keys(), ...targets.keys()]);
  const orders = [];
  for (const s of symbols) {
    const price = priceOf(s);
    if (!price) continue;
    const held = (positions.get(s)?.qty || 0) * price;
    const delta = (targets.get(s) || 0) * equity - held;
    if (Math.abs(delta) < equity * 0.015) continue;
    orders.push({ symbol: s, price, delta, heldQty: positions.get(s)?.qty || 0 });
  }
  orders.sort((a, b) => a.delta - b.delta);
  let failures = 0;
  for (const o of orders) {
    const side = o.delta < 0 ? 'sell' : 'buy';
    const qty = side === 'sell'
      ? Math.min(o.heldQty, Math.abs(o.delta) / o.price)
      : o.delta / o.price;
    if (qty <= 0) continue;
    const limit = side === 'sell' ? o.price * 0.9975 : o.price * 1.0025;
    for (const chunk of splitQty(qty, o.price, equity)) {
      try {
        await placeOrder({ symbol: o.symbol, side, type: 'limit',
          qty: chunk.toFixed(6), limit_price: limit.toFixed(2),
          extended_hours: false });
      } catch (e) {
        failures += 1;
        console.error('order failed', side, o.symbol, e.message);
      }
    }
  }
  if (failures) {
    // Leave the slot unconsumed so the next tick retries the remaining
    // gaps instead of sitting flat after a venue refusal.
    delete state.slotsDone[slotKey];
    console.error(slot, 'incomplete:', failures, 'order(s) refused, will retry');
  }
  saveState();
}

console.log('Cakra Week Equities bot starting, commit8', COMMIT8, DRY ? '(dry run)' : '');
for (;;) {
  try { await tick(); } catch (e) { console.error(new Date().toISOString(), 'tick error', e.message); }
  if (process.env.ONCE === '1') break;
  await new Promise((r) => setTimeout(r, POLL_SEC * 1000));
}
