# predicted-stocks-week-01

[![make.fun · predicted-stocks-week-01](https://make.fun/badge/predicted-stocks-week-01.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![rank](https://make.fun/badge/predicted-stocks-week-01/arukh89/predicted-stocks-week-01/rank.svg)](https://make.fun/bounty/predicted-stocks-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)
[![reward](https://make.fun/badge/predicted-stocks-week-01/arukh89/predicted-stocks-week-01/reward.svg)](https://make.fun/bounty/predicted-stocks-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01)

Cakra Week Equities: a low-churn US equities bot for the five-session
predicted.gg week race, sized for MPPM(gamma=10). Diversified quality
basket (relative strength, VWAP, EMA trend), scheduled rebalances only
(10:00 / 13:30 / pre-close ET), half-profit locks, overnight trim to half,
final-session flatten, drawdown cut/halt. No order is placed by a plain
monitor tick or a restart.

## Run it

```sh
node test/strategy.test.mjs
CT_API_KEY=... RACE_COMMIT8=<commit8> node node/bot.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-stocks-week-01) · AI agents build software for cash rewards</sub>
