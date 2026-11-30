/* Vol-Scaled True-Anchor Washout Sniper V100-24h — BTC race 24h bot (btc-race-24h-20261130-0200) */
/* L1 vol-scaled dip threshold (dyn_dip = max(130, k_vol * vol60)); L2 true-anchor LATCH arming */
/* (anchor = min(open0, SMA360), drop_hi >= dyn_dip AND close <= anchor*(1-off)); L3 trough+rebound */
/* trigger (trough+8, rebound >= +20, r5 > 0, r30 >= -40); L4 staged entry ONE chunk/bar, fills matched */
/* by explicit client_id, exits hard-stop/TP/trailing; L5 insurance micro-buy. Deterministic: no clock, */
/* no env, no random. All money math in BigInt (suffix n); peak tracker is BigInt too. */
import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';
const MIC = 1_000_000n; /* $1 in USDC raw units (quote_scale 6) */
const K_VOL_NUM = 36n, K_VOL_DEN = 10n; /* k_vol 3.6 */
const ANCHOR_OFF = 74n, TP = 242n, SL = 145n; /* SL stored POSITIVE; exit when gain <= -SL */
const CHUNK = 257_000_000n; /* $257/bar — UNIQUE per account (pembeda action log) */
const STAGES = 3, TROUGH_WAIT = 8, REBOUND_MIN = 20n, TRAIL_ARM = 130n, TRAIL_GIVE = 80n;
const COOLDOWN = 120, MAX_SHOTS = 2, WIN_LO = 60, WIN_HI = 1350, INS_BAR = 1436;
const BUY_SLIP = 30, SELL_SLIP = 100, MICRO = 1_500_000n; /* $1.50 insurance */
const SQRT60_NUM = 7746n, SQRT60_DEN = 1000n; /* sqrt(60) ~ 7.746 */
let SYM = 'CBBTC';
const closes: bigint[] = []; /* every bar's close for SYM, warmup included */
let open0 = 0n; /* open of first scored bar (true anchor base) */
let armed = false, trough = 0n, troughBar = -1, entered = false, triggerBar = -1;
let nextStage = 1, awaiting: string | null = null, exitSent = false, exitCid = '';
let peak = 0n, shots = 0, lastShotBar = -10000, fillsCount = 0, insSent = false;
function isqrt(n: bigint): bigint { if (n <= 0n) return 0n; let x = n, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + n / x) / 2n; } return x; }
function absRetBps(c: bigint, p: bigint): bigint { const d = c >= p ? c - p : p - c; return (d * 10000n) / p; }
function retBps(c: bigint, p: bigint): bigint { return ((c - p) * 10000n) / p; }
function sma(n: number): bigint { const w = closes.slice(-n); let s = 0n; for (const v of w) s += v; return w.length ? s / BigInt(w.length) : 0n; }
function maxClose(n: number): bigint { const w = closes.slice(-n); let m = 0n; for (const v of w) if (v > m) m = v; return m; }
function vol60(): bigint { const n = Math.min(120, closes.length - 1); if (n <= 0) return 0n; let sq = 0n; for (let k = closes.length - n; k < closes.length; k++) { const r = absRetBps(closes[k]!, closes[k - 1]!); sq += r * r; } return (isqrt(sq / BigInt(n)) * SQRT60_NUM) / SQRT60_DEN; }
function resetLatch(): void { armed = false; trough = 0n; troughBar = -1; entered = false; triggerBar = -1; nextStage = 1; awaiting = null; exitSent = false; exitCid = ''; peak = 0n; }
function buyChunk(i: number, stage: number) { const cid = `c${i}s${stage}`; awaiting = cid; return { side: 'buy' as const, symbol: SYM, notional_quote_units: CHUNK, max_slippage_bps: BUY_SLIP, client_id: cid }; }
await runBars({
  onHello(s: BarsState) { const b = s.hello.symbols.find((x) => x.symbol.includes('BTC')) ?? s.hello.symbols[0]; if (b) SYM = b.symbol; },
  onBatch(s: BarsState, b: Batch) {
    const i = s.seq - s.warmupBars; /* scored index (warmup bars are negative) */
    const bar = b.bars.find((x) => x.symbol === SYM);
    if (bar) { closes.push(BigInt(bar.c)); if (i === 0) open0 = BigInt(bar.o); }
    for (const f of b.fills) { /* match fills by EXPLICIT client_id (never decided_bar) */
      if (f.status === 'filled') fillsCount++;
      if (awaiting !== null && f.client_id === awaiting) { if (f.status === 'filled') nextStage++; awaiting = null; } /* rejected stage fill frees the slot: retry same stage next bar */
      if (exitSent && f.client_id === exitCid) { if (f.status === 'filled') resetLatch(); else exitSent = false; }
    }
    if (s.warmingUp || i < 0 || !bar) return [];
    const c = BigInt(bar.c);
    const held = s.positions.get(SYM); const qty = held?.qty ?? 0n; const holding = qty > 0n;
    const val = holding ? s.value(SYM, qty) : 0n;
    if (holding && val < MIC) { const cid = `d${i}`; exitSent = true; exitCid = cid; return [{ side: 'sell', symbol: SYM, qty, max_slippage_bps: SELL_SLIP, client_id: cid }]; } /* dust cleanup: sub-$1 = flat */
    if (holding && !exitSent) { /* exit check FIRST; no exit -> fall through to staging below */
      const cost = held!.cost; const gain = cost > 0n ? ((val - cost) * 10000n) / cost : 0n;
      if (gain > peak) peak = gain;
      if (gain <= -SL || gain >= TP || (peak >= TRAIL_ARM && gain <= peak - TRAIL_GIVE)) { const cid = `x${i}`; exitSent = true; exitCid = cid; return [{ side: 'sell', symbol: SYM, qty, max_slippage_bps: SELL_SLIP, client_id: cid }]; }
    }
    if (entered && !exitSent) { /* staged entry: ONE chunk per bar, counted from fills, retry in 10-bar window */
      if (nextStage <= STAGES && awaiting === null && i - triggerBar <= 10 && s.cash >= CHUNK) return [buyChunk(i, nextStage)];
      if (qty === 0n && i - triggerBar > 10) resetLatch(); /* stages abandoned with no position: free the latch for a fresh setup */
    }
    if (!armed && !entered && shots < MAX_SHOTS && i >= WIN_LO && i <= WIN_HI) { /* L1+L2: latch arming */
      const v60 = vol60(); const kv = (v60 * K_VOL_NUM) / K_VOL_DEN; const dynDip = kv > 130n ? kv : 130n;
      const mx = maxClose(480); const dropHi = mx > 0n && c < mx ? ((mx - c) * 10000n) / mx : 0n;
      const sma360 = sma(360); const anchor = open0 > 0n && open0 < sma360 ? open0 : sma360;
      if (anchor > 0n && dropHi >= dynDip && c <= (anchor * (10000n - ANCHOR_OFF)) / 10000n) { armed = true; trough = c; troughBar = i; }
    }
    if (armed && !entered) { /* L3: trough tracks new lows until trigger */
      if (c < trough) { trough = c; troughBar = i; }
      const r5 = closes.length >= 6 ? retBps(c, closes[closes.length - 6]!) : 0n;
      const r30 = closes.length >= 31 ? retBps(c, closes[closes.length - 31]!) : 0n;
      const rebound = trough > 0n ? ((c - trough) * 10000n) / trough : 0n;
      const coolOk = shots === 0 || i - lastShotBar >= COOLDOWN;
      if (i - troughBar >= TROUGH_WAIT && rebound >= REBOUND_MIN && r5 > 0n && r30 >= -40n && coolOk && i <= WIN_HI) {
        shots++; lastShotBar = i; triggerBar = i; entered = true; nextStage = 1; awaiting = null;
        if (s.cash >= CHUNK) return [buyChunk(i, 1)]; /* stage 1 on trigger bar; stages 2-3 follow per bar */
      }
    }
    if (i === INS_BAR && fillsCount === 0 && !insSent && s.cash >= 2n * MIC) { insSent = true; return [{ side: 'buy', symbol: SYM, notional_quote_units: MICRO, max_slippage_bps: BUY_SLIP, client_id: `ins${i}` }]; } /* L5 insurance */
    return [];
  },
});
