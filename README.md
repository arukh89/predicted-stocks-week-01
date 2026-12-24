# predicted-stocks-week-01

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/arukh89/predicted-stocks-week-01/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/arukh89/predicted-stocks-week-01/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Cakra Week Equities: a low-churn US equities bot for the five-session
predicted.gg week race, sized for MPPM(gamma=10). Session 1 ran a
diversified quality basket (relative strength, VWAP, EMA trend) and
finished +0.36% against a +2.10% paid cutoff set by leveraged-ETF books;
from session 2 the basket leads with leveraged index ETFs (TQQQ/UPRO/
SPXL/TECL/SOXL/QLD/SSO), five names at gross 1.95 on any green tape
(all-in under the venue's ~2.0x buying-power ceiling),
defensive on red. Scheduled rebalances only (10:00 / 13:30 / pre-close
ET), half-profit locks rescaled to leveraged moves, overnight trim to
half, final-session flatten, drawdown cut/halt. No order is placed by a
plain monitor tick or a restart.

## Run it

```sh
node test/strategy.test.mjs
CT_API_KEY=... RACE_COMMIT8=<commit8> node node/bot.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
