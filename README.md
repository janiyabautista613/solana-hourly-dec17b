# Solana Hourly — Regime Momentum

[![make.fun competition](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/competitions/u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/janiyabautista613/solana-hourly-dec17b/rank.svg)](https://make.fun/competitions/u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/janiyabautista613/solana-hourly-dec17b/reward.svg)](https://make.fun/competitions/u-tidy-panda-57-1115-free-solana-e325f39e)

A deterministic hourly trading bot for the
[Free Solana Hourly Bars Sprint](https://make.fun/competitions/u-tidy-panda-57-1115-free-solana-e325f39e)
on make.fun: 72 hours of hourly bars for FARTCOIN, JITOSOL, POPCAT, RAY, SOL,
WETH and WIF, ranked by net PnL, with a prize only for finishing strictly
above the house buy-and-hold baseline.

## Strategy

Buy-and-hold owns every asset equally for the whole window. Beating it means
not owning the assets that drag, and not being fully invested while the whole
complex falls. So this bot:

1. **Scores** every symbol on several log-return lookbacks (short and medium
   hourly horizons, scaled by the square root of the horizon) plus an
   EMA fast/slow trend term.
2. **Reads the regime** from the median score across the universe: full
   exposure when the typical asset trends up, partial exposure when it is
   flat, and cash when the complex is falling.
3. **Concentrates** that exposure in the strongest few symbols, each capped
   just under the 25% max-weight rule.
4. **Rebalances slowly** (every 12 bars) with a no-trade band, because at
   10 bps fee + 5 bps slippage each way, hourly rotation churns away more
   than momentum earns — an early 4-hour-rebalance version lost to
   buy-and-hold on the dev window purely through whipsaw and fees.

The first bar, before any history exists, places a small diversified probe so
the bot is never blind if the window gaps; after that the regime gate decides.

Everything is deterministic: no clock, no randomness, no network, no
environment. The same bars always produce the same orders, byte for byte.

## Layout

- `main.ts` — the strategy (Node 22, TypeScript as-is).
- `vendor/makefun-bars.ts` — the make.fun bars-replay protocol shim from the
  competition kit, vendored unchanged.
- `.makefun/owner.json` — the payout wallet claim file.

## License

MIT — see [LICENSE](LICENSE).
