// SPDX-License-Identifier: MIT
// Regime-aware cross-sectional momentum for hourly Solana bars.
//
// Idea, in one paragraph: buy-and-hold owns every asset equally for the whole
// window, so beating it means (a) not owning the assets that drag, and
// (b) not being fully invested when the whole complex is falling. This bot
// scores every symbol on several log-return lookbacks plus an EMA trend
// term, takes the median score as the market regime, scales total exposure
// with that regime, and concentrates the exposure in the strongest few
// symbols. It rebalances on a fixed cadence with a no-trade band so fees
// (10 bps + 5 bps slippage each way, plus pool impact) do not eat the edge.
// Everything is deterministic: no clock, no randomness, no environment.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

// Tuned on the kit's dev window with a local simulator (next-open fills,
// 15 bps cost each way) over every rolling 72-hour slice, and checked on a
// sign-mirrored copy of the same window so the gate is not purely a bet on
// the dev window's downtrend. The consistent lessons were: rebalance every
// 12 bars, not 4 (whipsaw + fees), keep the top 5 rather than concentrating
// harder, and keep a small first-bar probe.
const LOOKBACKS: Array<[number, number]> = [
  [4, 1],
  [12, 1],
];
const EMA_WEIGHT = 0.3;
const EMA_FAST = 6;
const EMA_SLOW = 30;
const TOP_K = 5;
const REBALANCE_EVERY = 12; // bars between target recomputations
const BAND = 0.01; // ignore weight drift smaller than 1% of equity
const MAX_WEIGHT = 0.24; // stay just under the 25% cap
const INIT_EXPOSURE = 0.2; // first-bar diversified probe before any history
const REGIME_STRONG = 0.003; // median score above this: full exposure
const REGIME_FLAT_EXPOSURE = 0.5; // median score near zero: partial exposure
const MIN_SCORE = -0.003; // a chosen symbol may be slightly negative, no worse
const MAX_SLIPPAGE_BPS = 300;

const history = new Map<string, number[]>();
let decidedBars = 0;

function ema(values: number[], period: number): number {
  const alpha = 2 / (period + 1);
  let e = values[0]!;
  for (let i = 1; i < values.length; i++) e = alpha * values[i]! + (1 - alpha) * e;
  return e;
}

function score(closes: number[]): number {
  let s = 0;
  for (const [lb, w] of LOOKBACKS) {
    if (closes.length > lb) {
      s += (w * Math.log(closes[closes.length - 1]! / closes[closes.length - 1 - lb]!)) / Math.sqrt(lb);
    }
  }
  if (closes.length >= 3) {
    s += EMA_WEIGHT * Math.log(ema(closes, EMA_FAST) / ema(closes, EMA_SLOW));
  }
  return s;
}

function median(xs: number[]): number {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const h = history.get(bar.symbol) ?? [];
      h.push(Number(BigInt(bar.c)));
      history.set(bar.symbol, h);
    }
    if (state.warmingUp) return [];

    const symbols = state.hello.symbols.map((s) => s.symbol).filter((s) => state.close(s) !== null);
    if (symbols.length === 0) return [];

    const firstDecision = decidedBars === 0;
    if (!firstDecision && decidedBars % REBALANCE_EVERY !== 0) {
      decidedBars++;
      return [];
    }
    decidedBars++;

    // Target weights (fraction of equity) per symbol.
    const targets = new Map<string, number>();
    if (firstDecision) {
      for (const s of symbols) targets.set(s, INIT_EXPOSURE / symbols.length);
    } else {
      const scores = new Map(symbols.map((s) => [s, score(history.get(s) ?? [])]));
      const regime = median([...scores.values()]);
      // Exposure: full when the median asset is trending up, partial when
      // flat, zero when the complex is falling.
      const exposure = regime > REGIME_STRONG ? 1 : regime > -REGIME_STRONG ? REGIME_FLAT_EXPOSURE : 0;
      const ranked = [...symbols].sort((a, b) => scores.get(b)! - scores.get(a)!);
      const chosen = ranked.slice(0, TOP_K).filter((s) => scores.get(s)! > MIN_SCORE);
      if (exposure > 0 && chosen.length > 0) {
        const each = Math.min(MAX_WEIGHT, exposure / chosen.length);
        for (const s of chosen) targets.set(s, each);
      }
    }

    const equity = Number(state.equity);
    const orders: OrderInput[] = [];
    // Sells first so the reply never asks for cash it does not yet have
    // (sale proceeds do not fund buys in the same reply anyway).
    for (const s of symbols) {
      const pos = state.positions.get(s);
      if (!pos || pos.qty === 0n) continue;
      const current = Number(state.value(s, pos.qty));
      const target = (targets.get(s) ?? 0) * equity;
      if (current > target + BAND * equity) {
        const sellValue = current - target;
        const sellQty = target <= 0 ? pos.qty : (pos.qty * BigInt(Math.floor(sellValue))) / BigInt(Math.max(1, Math.floor(current)));
        if (sellQty > 0n) {
          orders.push({ side: 'sell', symbol: s, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
    }
    let cashLeft = Number(state.cash);
    for (const s of symbols) {
      const target = (targets.get(s) ?? 0) * equity;
      if (target <= 0) continue;
      const pos = state.positions.get(s);
      const current = pos ? Number(state.value(s, pos.qty)) : 0;
      const room = Number(state.weightRoom(s));
      const buy = Math.min(target - current, room, cashLeft * 0.999);
      if (buy > BAND * equity && buy >= Number(BigInt(state.hello.fees.min_notional_quote_units))) {
        orders.push({
          side: 'buy',
          symbol: s,
          notional_quote_units: BigInt(Math.floor(buy)),
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
        cashLeft -= buy;
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
