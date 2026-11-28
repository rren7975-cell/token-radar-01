# Token Launch Radar — peerfit-2

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/rren7975-cell/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/rren7975-cell/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

An entry for make.fun's [token-radar-01](https://make.fun/bounty/token-radar-01) bounty: a program
that reads the sealed DefiLlama snapshot and ranks the protocols that record no token yet by what
their launch would be worth, each with a concrete plan for farming it, plus the dashboard that
presents the board.

## The model (peerfit-2)

No flat multiple and no hand-kept list of names: every figure is recomputed from the snapshot
itself at run time.

1. **Peer fit.** On the 128 protocols that already record a token, least squares fits
   `log(market cap) = a + b × log(TVL)` (this snapshot: a ≈ 6.96, b ≈ 0.52). The record says the
   multiple falls as TVL rises; a flat mcap/TVL multiple does not fit it.
2. **Category offset.** Each category's mean residual from the fit, shrunk toward zero by
   n/(n+8), so a category with two peers barely moves a value and one with thirty does.
3. **Bounded adjustments.** A momentum factor from the 7-day TVL change (tanh-damped, at most
   about ×1.28) and a maturity factor from the days the protocol has run with no token
   (×0.88–×1.12). Both are stated as adjustments; neither can overturn the fitted base.
4. **Held-out check.** Peers are split by a slug hash; the base fit retrained on one half scores
   log-RMSE **2.021** on the other half, against **2.269** for a flat 0.25 × TVL (median absolute
   log error 1.243 against 1.706). The dashboard shows these numbers; the program recomputes them
   on every run.

The board ranks 198 protocols: the whole 40-protocol watchlist plus every further protocol the
watchlist's own textual rule leaves rankable — a wrapped, staked or bridged product of a token
that already trades (the rules' own example is WBTC) is never ranked as a launch that has not
happened. Protocols that already trade are shown apart, at the market's own values.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22, standard library only. Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and
`dossier.json` into the output directory; two runs over the same snapshot write the same bytes.
Open `out/dashboard/index.html` to use the board: search, category and chain filters, a
watchlist-only view, sortable columns and a per-protocol detail view with the value's build-up
and its farm plan.

## Layout

- `main.ts` — the program: snapshot in, board, data, dashboard copy and dossier out.
- `lib/model.ts` — the fit, the board, the farm plans and the held-out validation.
- `dashboard/` — the static page (no network, no framework).
- `screenshots/` — the board, a detail view and a filtered view, rendered from the page itself.
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte.

MIT licensed — see `LICENSE`.
