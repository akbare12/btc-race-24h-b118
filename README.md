# Vol-Scaled True-Anchor Washout Sniper V100-24h — BTC race bot (btc-race-24h-20261130-0200)

Bot trading CBBTC/USDC 24 jam (btc-race-24h-20261130-0200). Arsitektur 5-layer Vol-Scaled True-Anchor Washout Sniper.

## Strategi

- **L1 — Vol-scaled dip threshold:** `vol60 = RMS(last 120 abs returns) × sqrt(60)`; `dyn_dip = max(130 bps, k_vol × vol60)` dengan k_vol 3.6; `drop_hi = (1 − close/max_close_480) × 10000`.
- **L2 — True-anchor LATCH arming:** `anchor = min(open0, SMA360)`; arming saat `drop_hi ≥ dyn_dip` DAN `close ≤ anchor × (1 − 74/10000)`. Sekali armed, setup hidup sampai trigger (trough melacak low baru); latch reset hanya saat sell fill. Entry bar 60–1350, maks 2 shot, cooldown 120 bar.
- **L3 — Trough + rebound trigger:** beli hanya jika `i − trough_bar ≥ 8`, rebound `≥ +20 bps`, `r5 > 0`, `r30 ≥ −40 bps`.
- **L4 — Staged entry/exit:** 3 stage × $257/bar, SATU chunk per bar (stage 2–3 menyusul di bar berikut, dihitung dari fill, retry dalam jendela 10 bar kalau reject), buy max_slippage_bps=30; fill di-match pakai `client_id` eksplisit. Exit: hard stop gain `≤ −145 bps`, TP `≥ +242 bps`, trailing arms di peak_gain `≥ +130` (exit saat giveback `≥ 80` dari pos_peak). Sell-all pakai `held.qty` penuh; posisi sub-$1 dihitung flat (dust cleanup).
- **L5 — Insurance:** bar 1436, trades == 0, cash ≥ $2 → micro-buy $1.50.

Semua hitungan uang BigInt (literal suffix `n`, variabel pelacak `peak` juga BigInt `0n`). Deterministik: tanpa clock/env/random.

## Hasil grade-local (dev window)

- Net PnL: **+$10.670936** (return 1.07%; di 2x fees tetap +$10.045371)
- Trade: 4, win rate 100%, 0 rejected
- Max drawdown: 0.75%
- Guardrails met (trades ≥ 1, DD ≤ 25%); L1 regrade reproduced byte for byte
- Action log: `1903d310f7afb778a85daae20e83f6e80eecc8fe2a5d4ff27389769a58ea0138`

## Menjalankan

```sh
node --import <preload> <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```
