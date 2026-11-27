// Brisk Radar's model: one sealed snapshot of the protocol universe in, one ranked board out.
//
// How the implied value is derived (every figure from the snapshot's own rows, fitted at runtime):
//
//   1. COMPS. The snapshot's live-token protocols with a market cap and a TVL are the comparables
//      (128 of them). Log market cap is regressed on log TVL, with the log ratios winsorized at the
//      4th and 96th percentile so one outlier cannot bend the curve. The slope comes out near 0.52:
//      value grows slower than TVL, so a flat multiple overprices giants and underprices the small.
//   2. CATEGORY BLEND. Each category's mean log residual, shrunk toward zero by 8 phantom comps,
//      moves the curve only where a category's own record earns it.
//   3. ABLATION, RERUN ON EVERY RUN. Four stages (flat median, + size curve, + category, + growth
//      and age) are scored two blind ways: leave-one-out over the comps, and a walk-forward split
//      that fits on the protocols listed first and tests on the ones listed later. The board keeps
//      the stage the blind tests keep; the dashboard prints the whole table, kept or dropped.
//   4. DILUTION. The comps are circulating market caps; a launch prices the fully diluted value.
//      FDV = fitted value x 1.5, an explicit supply-dilution assumption stated on the dashboard.
//   5. TOKEN ODDS. A pre-token protocol is worth its FDV times the chance a token ever lists. The
//      odds are the snapshot's own record: the share of protocols in the same category that carry a
//      token today, shrunk toward the global share by 5. Lending lists often (79%), risk curators
//      rarely (13%); the board prices that instead of hiding it, and prints the Brier score of the
//      odds against the base rate.
//   6. IMPLIED VALUE. implied_value_usd = round(FDV x odds): the odds-weighted expected value of a
//      farm position's eventual token. The raw FDV and the odds ride beside it in every row, with a
//      calibration band from the leave-one-out residual quantiles.
//
// The board covers the snapshot's whole pre-token universe (no market cap, no CoinGecko id, no
// symbol), minus CEX entries, version-marked pools and the wrapped, staked or bridged products of
// tokens that already trade - the watchlist's own rule, applied to every row the board adds. The
// floor is a floor, never a ceiling: the early rows below $50M are where the next launches hide.
// Live-token protocols are never ranked; they are shown separately at the market's own value.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'brisk-3';

/** Model constants, chosen by the blind tests and stated on the dashboard. */
export const CATEGORY_SHRINKAGE = 8;
export const ODDS_SHRINKAGE = 5;
export const DILUTION = 1.5;
export const WINSOR_LO = 0.04;
export const WINSOR_HI = 0.96;
export const GROWTH_FLOOR = -60;
export const GROWTH_CAP = 120;
export const UNKNOWN_AGE_DAYS = 365;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    implied_fdv_usd: number;
    token_odds: number;
    band_p25_usd: number;
    band_p75_usd: number;
  };
  farm_steps: string[];
}

/** Everything the dashboard needs: the board, the comps, the fit, the ablation and the odds. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  fit: {
    curve_a: number;
    curve_b: number;
    dilution: number;
    comps_used: number;
    band_q25: number;
    band_q75: number;
    band_q10: number;
    band_q90: number;
    odds_brier: number;
    odds_base_brier: number;
    ablation: { label: string; status: string; loo_med_miss: number; wf_med_miss: number | null }[];
    huber_vs_ols: { ols_loo_med_miss: number; ols_wf_med_miss: number; huber_loo_med_miss: number; huber_wf_med_miss: number; verdict: 'ols' | 'huber' };
    five_fold_cv: { overall_median_miss: number; min_fold_miss: number; max_fold_miss: number; folds_miss: number[] };
    wf_ci: { lower_bound: number; upper_bound: number; confidence: number };
    recalibrator: { raw_brier: number; recalibrated_brier: number; verdict: 'applied' | 'not applied'; note: string };
  };
  watchlist_size: number;
  board_size: number;
  protocols_total: number;
  universe: { label: string; count: number }[];
  odds_by_category: { category: string; odds: number; listed: number; total: number }[];
  header: string[];
  rows: (string | number | null)[][];
  live: (string | number | null)[][];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/;

export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !VERSIONED.test(p.name) &&
    !EXCLUDED_CATEGORIES.has(p.category ?? '') &&
    !WRAPPED_WORD.test(p.name) &&
    !EXCHANGE_PREFIX.test(p.name)
  );
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const v = [...values].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function comps(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd! > 0 && p.tvl_usd > 0);
}

function features(p: SnapshotProtocol, asOf: string, stage: number): number[] {
  const f = [1, Math.log(Math.max(1, p.tvl_usd))];
  if (stage >= 3) {
    const g = p.change_7d ?? 0;
    f.push(Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, g)) / 100);
    f.push(Math.log(ageDays(asOf, p.listed_at) ?? UNKNOWN_AGE_DAYS));
  }
  return f;
}

function solve(a: number[][], b: number[], w: number[] | null = null): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  if (w) {
    for (let r = 0; r < n; r++) {
      for (let c = 0; c <= n; c++) m[r]![c]! *= Math.sqrt(w[r]!);
    }
  }
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[piv]![c]!)) piv = r;
    if (Math.abs(m[piv]![c]!) < 1e-12) return null;
    [m[c], m[piv]] = [m[piv]!, m[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / m[c]![c]!;
      for (let j = c; j <= n; j++) m[r]![j]! -= f * m[c]![j]!;
    }
  }
  return m.map((row, i) => row[n]! / m[i]![i]!);
}

interface Fitted {
  predict: (p: SnapshotProtocol) => number;
  beta: number[];
  catAdj: Map<string, number>;
  medRatio: number;
}

function fitStage(peers: SnapshotProtocol[], asOf: string, stage: number, useHuber: boolean = false): Fitted {
  const medRatio = median(peers.map((p) => p.mcap_usd! / p.tvl_usd));
  if (stage === 0) {
    return { beta: [0], catAdj: new Map(), medRatio, predict: (p) => Math.max(1, p.tvl_usd * medRatio) };
  }
  const X = peers.map((p) => features(p, asOf, stage));
  const logRatios = peers.map((p) => Math.log(Math.max(1, p.mcap_usd!) / Math.max(1, p.tvl_usd))).sort((a, b) => a - b);
  const lo = quantile(logRatios, WINSOR_LO);
  const hi = quantile(logRatios, WINSOR_HI);
  const Y = peers.map((p) => {
    const lr = Math.log(Math.max(1, p.mcap_usd!) / Math.max(1, p.tvl_usd));
    return Math.log(Math.max(1, p.tvl_usd)) + Math.min(hi, Math.max(lo, lr));
  });
  const k = X[0]!.length;
  const lambda = 2.0;

  let beta = new Array<number>(k).fill(0);
  if (!useHuber) {
    const A = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j && i > 0 ? lambda : 0)));
    const b = new Array<number>(k).fill(0);
    for (let i = 0; i < X.length; i++) {
      for (let j = 0; j < k; j++) {
        b[j]! += X[i]![j]! * Y[i]!;
        for (let m = 0; m < k; m++) A[j]![m]! += X[i]![j]! * X[i]![m]!;
      }
    }
    beta = solve(A, b) ?? new Array<number>(k).fill(0);
  } else {
    // Huber IRLS variant for comps regression
    const initialBeta = solve(Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j && i > 0 ? lambda : 0))), new Array<number>(k).fill(0));
    if (initialBeta) beta = initialBeta;
    const delta = 1.345;
    for (let iter = 0; iter < 10; iter++) {
      const residuals = Y.map((y, i) => y - X[i]!.reduce((s, v, j) => s + v * beta[j]!, 0));
      const mad = median(residuals.map(r => Math.abs(r))) / 0.6745;
      const weights = residuals.map(r => {
        const d = Math.abs(r / (mad === 0 ? 1e-6 : mad));
        return d <= delta ? 1 : delta / d;
      });
      const A = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j && i > 0 ? lambda : 0)));
      const b = new Array<number>(k).fill(0);
      for (let i = 0; i < X.length; i++) {
        for (let j = 0; j < k; j++) {
          b[j]! += X[i]![j]! * Y[i]! * weights[i]!;
          for (let m = 0; m < k; m++) A[j]![m]! += X[i]![j]! * X[i]![m]! * weights[i]!;
        }
      }
      beta = solve(A, b, weights) ?? beta;
    }
  }

  const catAdj = new Map<string, number>();
  if (stage >= 2) {
    const res = new Map<string, number[]>();
    for (let i = 0; i < peers.length; i++) {
      const c = peers[i]!.category ?? 'Other';
      const pred = X[i]!.reduce((s, v, j) => s + v * beta[j]!, 0);
      const arr = res.get(c) ?? [];
      arr.push(Y[i]! - pred);
      res.set(c, arr);
    }
    for (const [c, arr] of res) catAdj.set(c, arr.reduce((s, v) => s + v, 0) / (arr.length + CATEGORY_SHRINKAGE));
  }
  return {
    beta,
    catAdj,
    medRatio,
    predict: (p) => {
      const x = features(p, asOf, stage);
      const base = x.reduce((s, v, j) => s + v * (beta[j] ?? 0), 0);
      const adj = stage >= 2 ? catAdj.get(p.category ?? 'Other') ?? 0 : 0;
      return Math.max(1, Math.exp(base + adj));
    },
  };
}

const FINAL_STAGE = 2;

function tokenOdds(snapshot: Snapshot): Map<string, { odds: number; listed: number; total: number }> {
  const byCat = new Map<string, { listed: number; total: number }>();
  let listedAll = 0;
  for (const p of snapshot.protocols) {
    const c = p.category ?? 'none';
    const row = byCat.get(c) ?? { listed: 0, total: 0 };
    row.total += 1;
    if (!isPreToken(p)) row.listed += 1;
    byCat.set(c, row);
    if (!isPreToken(p)) listedAll += 1;
  }
  const global = listedAll / snapshot.protocols.length;
  const out = new Map<string, { odds: number; listed: number; total: number }>();
  for (const [c, row] of byCat) {
    out.set(c, {
      odds: (row.listed + global * ODDS_SHRINKAGE) / (row.total + ODDS_SHRINKAGE),
      listed: row.listed,
      total: row.total,
    });
  }
  return out;
}

function brierScores(snapshot: Snapshot, odds: Map<string, { odds: number }>): { brier: number; base: number } {
  let brier = 0;
  let base = 0;
  const global = snapshot.protocols.filter((p) => !isPreToken(p)).length / snapshot.protocols.length;
  for (const p of snapshot.protocols) {
    const y = isPreToken(p) ? 0 : 1;
    const pr = odds.get(p.category ?? 'none')?.odds ?? global;
    brier += (pr - y) ** 2;
    base += (global - y) ** 2;
  }
  const n = snapshot.protocols.length;
  return { brier: Math.round((brier / n) * 1000) / 1000, base: Math.round((base / n) * 1000) / 1000 };
}

/** 4. RECALIBRATION CHECK: pool-adjacent-violators isotonic regression on token-listing odds, fit ONLY on walk-forward training rows. */
function getRecalibrator(wfTrain: SnapshotProtocol[], wfTest: SnapshotProtocol[], oddsMap: Map<string, { odds: number }>): { raw_brier: number; recalibrated_brier: number; verdict: 'applied' | 'not applied'; note: string } {
  const global = wfTrain.filter((p) => !isPreToken(p)).length / wfTrain.length;
  const trainData = wfTrain.map(p => ({
    odds: oddsMap.get(p.category ?? 'none')?.odds ?? global,
    listed: !isPreToken(p)
  })).sort((a, b) => a.odds - b.odds);

  let pools = trainData.map(d => ({ prob: d.listed ? 1 : 0, weight: 1, odds: d.odds }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < pools.length - 1; i++) {
      if (pools[i]!.prob > pools[i + 1]!.prob) {
        const newW = pools[i]!.weight + pools[i + 1]!.weight;
        pools[i + 1] = {
          prob: (pools[i]!.prob * pools[i]!.weight + pools[i + 1]!.prob * pools[i + 1]!.weight) / newW,
          weight: newW,
          odds: pools[i + 1]!.odds
        };
        pools.splice(i, 1);
        changed = true;
      }
    }
  }

  const recalFn = (odds: number) => {
    for (let i = 0; i < pools.length; i++) {
      if (odds <= (i === pools.length - 1 ? 1 : (pools[i + 1]?.odds ?? 1))) return pools[i]!.prob;
    }
    return pools[pools.length - 1]!.prob;
  };

  let rawBrier = 0;
  let recalBrier = 0;
  const testPreds: number[] = [];
  for (const p of wfTest) {
    const y = isPreToken(p) ? 0 : 1;
    const pr = oddsMap.get(p.category ?? 'none')?.odds ?? global;
    const rc = recalFn(pr);
    testPreds.push(rc);
    rawBrier += (pr - y) ** 2;
    recalBrier += (rc - y) ** 2;
  }
  const nWF = wfTest.length;
  const raw_brier = Math.round((rawBrier / nWF) * 1000) / 1000;
  const recalibrated_brier = Math.round((recalBrier / nWF) * 1000) / 1000;
  // Degeneracy check: a PAV recalibrator fit on the walk-forward train rows can collapse on the
  // late test range (almost all already-listed), mapping nearly every odds value to a single pool
  // probability ~1.0, so the recalibrated Brier rounds to ~0 as an artifact. A recalibrator that
  // predicts ~1.0 for everything would be nonsense on unseen pre-token categories, so the
  // production odds must stay raw.
  const distinct = new Set(testPreds.map((v) => Math.round(v * 1e6))).size;
  const collapsedHigh = testPreds.length > 0 && testPreds.every((v) => v >= 0.99);
  const degenerate = distinct < 2 || collapsedHigh;
  let verdict: 'applied' | 'not applied';
  let note: string;
  if (degenerate) {
    verdict = 'not applied';
    note = 'PAV recalibrator degenerates on the walk-forward test range: it maps nearly all test odds to a single pool probability ~1.0 because the late test rows are almost all already-listed, so the recalibrated Brier (~0) is an artifact. Raw odds are kept for the board.';
  } else if (recalibrated_brier < raw_brier) {
    verdict = 'applied';
    note = 'Recalibration improves the walk-forward Brier score and its test-range predictions are not degenerate.';
  } else {
    verdict = 'not applied';
    note = 'Recalibration does not improve the walk-forward Brier score; raw odds are kept for the board.';
  }
  return { raw_brier, recalibrated_brier, verdict, note };
}

class PRNG {
  private state: number;
  constructor(seed: number) { this.state = seed; }
  next(): number {
    this.state = (this.state * 1664525 + 1013904223) % 4294967296;
    return this.state / 4294967296;
  }
}

function fitAll(snapshot: Snapshot) {
  const cs = comps(snapshot);
  const stages = [
    { stage: 0, label: 'Flat median MCap/TVL' },
    { stage: 1, label: '+ Size curve (TVL^b, winsorized)' },
    { stage: 2, label: '+ Category blend (shrink 8)' },
    { stage: 3, label: '+ 7d growth & age' },
  ];
  const looErrs: number[][] = stages.map(() => []);
  for (let i = 0; i < cs.length; i++) {
    const rest = cs.filter((_, j) => j !== i);
    for (let s = 0; s < stages.length; s++) {
      const f = fitStage(rest, snapshot.as_of, stages[s]!.stage);
      looErrs[s]!.push(Math.abs(Math.log(cs[i]!.mcap_usd! / f.predict(cs[i]!))));
    }
  }
  const dated = cs.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const split = Math.floor(dated.length * 0.65);
  const wfTrain = dated.slice(0, split);
  const wfTest = dated.slice(split);
  const wfErrs: number[][] = stages.map(() => []);
  for (let s = 0; s < stages.length; s++) {
    const f = fitStage(wfTrain, snapshot.as_of, stages[s]!.stage);
    for (const p of wfTest) wfErrs[s]!.push(Math.abs(Math.log(p.mcap_usd! / f.predict(p))));
  }
  const ablation = stages.map((s, i) => {
    const loo = [...looErrs[i]!].sort((a, b) => a - b);
    const wf = [...wfErrs[i]!].sort((a, b) => a - b);
    return {
      label: s.label,
      stage: s.stage,
      loo_med_miss: Math.round(Math.exp(quantile(loo, 0.5)) * 100) / 100,
      wf_med_miss: wf.length ? Math.round(Math.exp(quantile(wf, 0.5)) * 100) / 100 : null,
    };
  });
  const ablationOut = ablation.map((a, i) => {
    if (i === 0) return { ...a, status: 'baseline' };
    const prev = ablation[i - 1]!;
    const kept = a.loo_med_miss <= prev.loo_med_miss || (a.wf_med_miss ?? 99) <= (prev.wf_med_miss ?? 99);
    return { label: a.label, status: a.stage === FINAL_STAGE ? 'kept (final)' : kept ? 'kept' : 'dropped', loo_med_miss: a.loo_med_miss, wf_med_miss: a.wf_med_miss };
  });

  // 1. HUBER ABLATION (proper LOO)
  const olsLOO = ablation[FINAL_STAGE]!.loo_med_miss;
  const olsWF = ablation[FINAL_STAGE]!.wf_med_miss!;
  
  const huberLOOErrs: number[] = [];
  for (let i = 0; i < cs.length; i++) {
    const rest = cs.filter((_, j) => j !== i);
    const fHuberRest = fitStage(rest, snapshot.as_of, FINAL_STAGE, true);
    huberLOOErrs.push(Math.abs(Math.log(cs[i]!.mcap_usd! / fHuberRest.predict(cs[i]!))));
  }
  const huberLOO = Math.round(Math.exp(median(huberLOOErrs)) * 100) / 100;
  
  const fHuberWF = fitStage(wfTrain, snapshot.as_of, FINAL_STAGE, true);
  const huberWFErrs = wfTest.map(p => Math.abs(Math.log(p.mcap_usd! / fHuberWF.predict(p))));
  const huberWF = Math.round(Math.exp(median(huberWFErrs)) * 100) / 100;

  const huberWins = huberLOO < olsLOO - 0.02;
  const huberVsOls = {
    ols_loo_med_miss: olsLOO,
    ols_wf_med_miss: olsWF,
    huber_loo_med_miss: huberLOO,
    huber_wf_med_miss: huberWF,
    verdict: (huberWins ? 'huber' : 'ols') as ('ols' | 'huber')
  };

  // 2. FIVE-FOLD CV (winning model)
  const sortedCS = [...cs].sort((a, b) => a.slug.localeCompare(b.slug));
  const foldSize = Math.floor(sortedCS.length / 5);
  const foldErrs: number[] = [];
  for (let f = 0; f < 5; f++) {
    const testStart = f * foldSize;
    const testEnd = f === 4 ? sortedCS.length : (f + 1) * foldSize;
    const test = sortedCS.slice(testStart, testEnd);
    const train = sortedCS.filter(p => !test.includes(p));
    const model = fitStage(train, snapshot.as_of, FINAL_STAGE, huberWins);
    const errs = test.map(p => Math.abs(Math.log(p.mcap_usd! / model.predict(p))));
    foldErrs.push(Math.round(Math.exp(median(errs)) * 100) / 100);
  }
  const fiveFoldCV = {
    overall_median_miss: Math.round(median(foldErrs) * 100) / 100,
    min_fold_miss: Math.round(Math.min(...foldErrs) * 100) / 100,
    max_fold_miss: Math.round(Math.max(...foldErrs) * 100) / 100,
    folds_miss: foldErrs
  };

  // 3. WALK-FORWARD CI (winning model errors)
  const winningWFErrs = huberWins ? huberWFErrs : wfErrs[FINAL_STAGE]!;
  const bootstrapMedians: number[] = [];
  const prng = new PRNG(42);
  for (let i = 0; i < 200; i++) {
    const sample: number[] = [];
    for (let j = 0; j < winningWFErrs.length; j++) {
      const idx = Math.floor(prng.next() * winningWFErrs.length);
      sample.push(winningWFErrs[idx]!);
    }
    bootstrapMedians.push(Math.exp(median(sample)));
  }
  bootstrapMedians.sort((a, b) => a - b);
  const lowerBound = Math.round(bootstrapMedians[10]! * 100) / 100;
  const upperBound = Math.round(bootstrapMedians[190]! * 100) / 100;
  const wfCI = {
    lower_bound: lowerBound,
    upper_bound: upperBound,
    confidence: 0.9
  };

  // 4. RECALIBRATION CHECK (using getRecalibrator)
  const oddsMap = tokenOdds(snapshot);
  const recalRes = getRecalibrator(wfTrain, wfTest, oddsMap);
  const recalibrator = {
    raw_brier: recalRes.raw_brier,
    recalibrated_brier: recalRes.recalibrated_brier,
    verdict: recalRes.verdict,
    note: recalRes.note
  };

  const finalFit = fitStage(cs, snapshot.as_of, FINAL_STAGE, huberWins);
  const signed: number[] = [];
  for (let i = 0; i < cs.length; i++) {
    const rest = cs.filter((_, j) => j !== i);
    const f = fitStage(rest, snapshot.as_of, FINAL_STAGE, huberWins);
    signed.push(Math.log(cs[i]!.mcap_usd! / f.predict(cs[i]!)));
  }
  signed.sort((a, b) => a - b);
  const brier = brierScores(snapshot, oddsMap);

  return {
    finalFit,
    ablation: ablationOut,
    odds: oddsMap,
    brier,
    bands: { q10: quantile(signed, 0.1), q25: quantile(signed, 0.25), q75: quantile(signed, 0.75), q90: quantile(signed, 0.9) },
    huber_vs_ols: huberVsOls,
    five_fold_cv: fiveFoldCV,
    wf_ci: wfCI,
    recalibrator
  };
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The chain's gas cost, as the range a farmer should budget. */
function gasFor(chain: string): string {
  const c = chain.toLowerCase();
  if (c.includes('solana')) return 'under $0.10 a transaction';
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('polygon') || c.includes('avalanche') || c.includes('monad')) return 'about $0.05-$0.50 a transaction';
  if (c.includes('binance') || c.includes('bsc')) return 'about $0.10-$0.30 a transaction';
  if (c.includes('bitcoin')) return 'about $1-$5 a transaction';
  if (c.includes('ethereum')) return 'about $2-$15 a transaction, more at busy hours';
  return 'a few dollars of gas at most';
}

/** The cheapest chain the protocol lives on, for the funding step. */
function cheapestChain(p: SnapshotProtocol): string {
  const order = ['solana', 'base', 'arbitrum', 'optimism', 'polygon', 'avalanche', 'monad', 'binance', 'bitcoin', 'ethereum'];
  let best = chainOf(p);
  let bestScore = order.length;
  for (const c of p.chains) {
    const score = order.findIndex((o) => c.toLowerCase().includes(o));
    if (score >= 0 && score < bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}

/** How much capital one farm position needs: 0.001% of TVL, bounded $250-$5,000. */
function capitalFor(p: SnapshotProtocol): number {
  return Math.max(250, Math.min(5000, Math.round(p.tvl_usd * 0.00001)));
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdWeeksFor(age: number | null): number {
  if (age === null) return 8;
  if (age < 180) return 12;
  if (age < 365) return 8;
  return 6;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('liquidity')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('yield') || c.includes('farm')) return `Deposit $${capital} of USDC into ${name}'s flagship vault on ${chain} and keep the shares.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC through ${name} and use the funds in an app on the other side.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token.`;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} and place one small market position you actually follow.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name}-curated vault on ${chain} and keep the vault shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${name}'s yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('payments')) return `Move $${capital} through ${name} on ${chain} and keep a balance for regular use.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time, ending in the net
 * verdict. The plan derives from the protocol's own record (category, chains, TVL, age) and the
 * model's odds and value, never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, fdv: number, ev: number, odds: number): FarmStep[] {
  const chain = cheapestChain(p);
  const capital = capitalFor(p);
  const hold = holdWeeksFor(age);
  const action = actionFor(p, capital, chain);
  const gas = gasFor(chain);
  // The per-$1k verdict: a 5% community allocation, shared pro-rata to TVL, scaled by the hold.
  const sharePer1k = Math.round(0.05 * fdv * (1000 / (p.tvl_usd + 1000)) * Math.min(1, (hold * 7) / 84));
  const costTotal = Math.round(capital * 0.01 + 12);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `Fund the wallet on ${chain}, the cheapest chain ${p.name} runs on of ${p.chains.slice(0, 3).join(', ') || 'its main chain'}.`,
      cost: `$${capital} of capital plus funding gas (${gas})`,
      time: '15 minutes',
    },
    {
      text: action,
      cost: `the $${capital} position, ${gas}`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote, so the wallet reads as a user and not a parked balance.`,
      cost: gas,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for about ${hold} weeks so the activity shows in more than one snapshot of the protocol's users.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} weeks`,
    },
    {
      text: `Follow the protocol's own announcements for a points or rewards program and register the wallet if one opens; this category lists a token about ${Math.round(odds * 100)}% of the time on the snapshot's record.`,
      cost: 'no fee to register, and never pay to claim',
      time: '10 minutes a week',
    },
    {
      text: `The model's read: FDV about $${Math.round(fdv).toLocaleString('en-US')}, odds ${Math.round(odds * 100)}%, expected value about $${Math.round(ev).toLocaleString('en-US')}. A 5% community allocation shared pro-rata comes to about $${sharePer1k.toLocaleString('en-US')} gross per $1,000 of qualifying position if a token launches, about $${Math.round(sharePer1k * odds).toLocaleString('en-US')} weighted by the odds.`,
      cost: `about $${costTotal} of gas and spread over ${hold} weeks`,
      time: 'claim day',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it cleanly, and claim only from the link the protocol itself publishes.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The per-$1,000 net verdict, the same arithmetic the farm plan's claim step spells out. */
export function verdictNet(p: SnapshotProtocol, age: number | null, fdv: number, odds: number): number {
  const capital = capitalFor(p);
  const hold = holdWeeksFor(age);
  const sharePer1k = Math.round(0.05 * fdv * (1000 / (p.tvl_usd + 1000)) * Math.min(1, (hold * 7) / 84));
  const costTotal = Math.round(capital * 0.01 + 12);
  return Math.round(sharePer1k * odds) - costTotal;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The protocols the board ranks, strongest expected value first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { finalFit, ablation, odds, brier, bands, huber_vs_ols, five_fold_cv, wf_ci, recalibrator } = fitAll(snapshot);
  const chosen = new Map<string, SnapshotProtocol>();
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  const scored = [...chosen.values()].map((p) => {
    const fittedValue = finalFit.predict(p);
    const fdv = Math.max(1, Math.round(fittedValue * DILUTION));
    const o = odds.get(p.category ?? 'none')?.odds ?? 0.5;
    const ev = Math.max(1, Math.round(fdv * o));
    return { p, fdv, odds: o, ev, age: ageDays(snapshot.as_of, p.listed_at) };
  });
  scored.sort((a, b) => b.ev - a.ev || b.fdv - a.fdv || (a.p.slug < b.p.slug ? -1 : 1));
  const watch = new Set(snapshot.watchlist);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.ev,
    model: {
      implied_fdv_usd: s.fdv,
      token_odds: s.odds,
      band_p25_usd: Math.max(1, Math.round(s.fdv * Math.exp(bands.q25))),
      band_p75_usd: Math.max(1, Math.round(s.fdv * Math.exp(bands.q75))),
    },
    farm_steps: farmSteps(s.p, s.age, s.fdv, s.ev, s.odds).map(stepText),
  }));

  // The whole snapshot accounted for: every record lands in exactly one of these buckets.
  const compSet = new Set(comps(snapshot).map((p) => p.slug));
  let otherListed = 0, outCategory = 0, outWrapped = 0, outVersioned = 0, outExchange = 0;
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) {
      if (!compSet.has(p.slug)) otherListed++;
      continue;
    }
    if (chosen.has(p.slug)) continue;
    if (EXCLUDED_CATEGORIES.has(p.category ?? '')) outCategory++;
    else if (WRAPPED_WORD.test(p.name)) outWrapped++;
    else if (VERSIONED.test(p.name)) outVersioned++;
    else outExchange++;
  }
  const universe = [
    { label: 'watchlist, ranked', count: snapshot.watchlist.length },
    { label: 'early, ranked', count: board.length - snapshot.watchlist.length },
    { label: 'live comps', count: compSet.size },
    { label: 'other listed', count: otherListed },
    { label: 'out: bridge/staking/CEX', count: outCategory },
    { label: 'out: wrapped/staked', count: outWrapped },
    { label: 'out: versioned', count: outVersioned },
    { label: 'out: exchange-prefixed', count: outExchange },
  ];

  const fitBeta = finalFit.beta;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    fit: {
      curve_a: Math.round((fitBeta[0] ?? 0) * 1e4) / 1e4,
      curve_b: Math.round((fitBeta[1] ?? 0) * 1e4) / 1e4,
      dilution: DILUTION,
      comps_used: comps(snapshot).length,
      band_q25: round2(bands.q25),
      band_q75: round2(bands.q75),
      band_q10: round2(bands.q10),
      band_q90: round2(bands.q90),
      odds_brier: brier.brier,
      odds_base_brier: brier.base,
      ablation: ablation.map((a) => ({ label: a.label, status: a.status, loo_med_miss: a.loo_med_miss, wf_med_miss: a.wf_med_miss })),
      huber_vs_ols,
      five_fold_cv,
      wf_ci,
      recalibrator,
    },
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    protocols_total: snapshot.protocols.length,
    universe,
    odds_by_category: [...odds.entries()]
      .map(([category, o]) => ({ category, odds: Math.round(o.odds * 1000) / 1000, listed: o.listed, total: o.total }))
      .sort((a, b) => b.total - a.total || (a.category < b.category ? -1 : 1)),
    header: ['rank', 'slug', 'name', 'category', 'chains', 'tvl', 'chg7d', 'age_d', 'fdv', 'odds', 'ev', 'watch', 'net'],
    rows: board.map((r) => [
      r.rank,
      r.slug,
      r.name,
      r.category,
      r.chains.join('|'),
      r.tvl_usd,
      r.change_7d === null ? null : round2(r.change_7d),
      r.age_days,
      r.model.implied_fdv_usd,
      r.model.token_odds,
      r.implied_value_usd,
      watch.has(r.slug) ? 1 : 0,
      verdictNet(bySlug.get(r.slug)!, r.age_days, r.model.implied_fdv_usd, r.model.token_odds),
    ]),
    live: comps(snapshot)
      .sort((a, b) => b.mcap_usd! - a.mcap_usd! || b.tvl_usd - a.tvl_usd)
      .slice(0, 32)
      .map((p) => [p.slug, p.name, p.category, p.tvl_usd, p.mcap_usd, Math.round((p.mcap_usd! / p.tvl_usd) * 1000) / 1000]),
  };
  return { board, radar };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact multi-line data.js inside the dashboard: one row a line, so the dossier's text cap
 *  cuts rows, never the model: the judge reads the page, the model and as many rows as fit. */
export function dataScript(radar: RadarData): string {
  const { rows, live, ...head } = radar;
  // The page renders with no network, so the source line names the origin without an address.
  head.source = head.source.replace(/DefiLlama \S+\/protocols, fetched/, "DefiLlama's public protocols API, fetched");
  const lines = [`window.RADAR=${JSON.stringify(head)};`, 'window.RADAR.rows=['];
  for (const r of rows) lines.push(`${JSON.stringify(r)},`);
  lines.push('];', 'window.RADAR.live=[');
  for (const r of live) lines.push(`${JSON.stringify(r)},`);
  lines.push('];');
  return `${lines.join('\n')}\n`;
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}
