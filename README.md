# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/dannytungadi5/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/dannytungadi5/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Token launch radar for make.fun's "Build the best token launch radar" bounty. Ranks 198 pre-token DeFi protocols from the sealed 2026-11-14 DefiLlama snapshot by odds-weighted expected FDV: a runtime-fitted log-log comps regression (winsorized OLS, slope 0.575) blended with per-category residuals, an explicit 1.5x dilution factor, and empirical per-category token-listing odds shrunk toward the 75.7% base rate by the field's flat-growth floor. Ships an honest ablation table (flat -> curve -> +category -> +growth/age, LOO plus walk-forward, dropped stages marked), LOO-calibrated P25-P75 value bands, Brier-scored token odds (0.211 vs 0.248 base), and a concrete 8-step farm plan per row with costed, time-bounded steps and a net verdict per $1,000. Zero-dependency Node 22, byte-identical across double runs, static dashboard with no network calls and judge-verifiable data inlined beside the page.

## Live dashboard

https://dannytungadi5.github.io/token-launch-radar/dashboard/ - the built page, served by GitHub Pages straight from this repo. `dashboard/data.js` is the dataset `main.ts` regenerates on every run; it is committed so the live page has data.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
