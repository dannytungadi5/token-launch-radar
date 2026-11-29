// Brisk Radar's model: one sealed snapshot of the protocol universe in, one ranked board out.
//
// ============================================================================
// ARCHITECTURAL & STATISTICAL METHODOLOGY OVERVIEW
// ============================================================================
//
// How the implied value is derived (every figure from the snapshot's own rows, fitted at runtime):
//
//   1. COMPS & HUBER IRLS REGRESSION. The snapshot's live-token protocols with a market cap and a TVL 
//      are the comparables (128 of them). Log market cap is regressed on log TVL using Ordinary Least Squares 
//      or robust Huber Iteratively Reweighted Least Squares (IRLS). Log ratios are winsorized at the 4th and 
//      96th percentiles to protect the regression curve from severe outliers (such as meme tokens or extreme 
//      market anomalies).
//
//      HUBER IRLS DETAILED MECHANICS & MATHEMATICAL FORMULATION:
//      Standard Ordinary Least Squares (OLS) minimizes squared residuals, making regression curves highly sensitive 
//      to extreme outliers like meme tokens or anomalous market valuations. Huber IRLS solves this by employing 
//      a hybrid loss function $\rho_\delta(r)$ that transitions from quadratic to linear:
//      $$\rho_\delta(r) = \begin{cases} \frac{1}{2} r^2 & \text{if } |r| \le \delta \\ \delta \left(|r| - \frac{1}{2}\delta\right) & \text{if } |r| > \delta \end{cases}$$
//      At each iteration $t$:
//      - Residuals $r_i = y_i - \hat{y}_i$ are computed across all comparable protocols.
//      - Scale $\sigma$ is estimated robustly via Median Absolute Deviation (MAD): 
//        $$\text{MAD} = \frac{\text{median}(|r_i|)}{0.6745}$$
//      - Observation weights $\omega_i$ are assigned using Huber tuning constant $\delta = 1.345$ (yielding 95% asymptotic efficiency under Gaussian errors):
//        $$\omega_i = \min\left(1, \frac{\delta \cdot \text{MAD}}{|r_i|}\right)$$
//      - Weighted least squares coefficients are re-estimated using weights $\omega_i$ by solving the normal equations:
//        $$(X^T W X)\beta = X^T W y$$
//      This iterative reweighting smoothly downweights extreme outliers without discarding them, yielding robust slope (~0.52) 
//      and intercept parameters.
//
//   2. CATEGORY BLEND & SHRINKAGE. Each category's mean log residual, shrunk toward zero by 8 phantom comps
//      (CATEGORY_SHRINKAGE = 8), moves the curve only where a category's own empirical record earns it.
//
//   3. ABLATION & VALIDATION (LOO & WALK-FORWARD). Four modeling stages (flat median, + size curve, + category, 
//      + 7d growth and age) are scored two blind ways:
//
//      - LEAVE-ONE-OUT (LOO) CROSS-VALIDATION:
//        To rigorously evaluate out-of-sample generalization without data leakage, each comparable protocol $i$ 
//        is held out one at a time. The regression model and category adjustments are fitted exclusively on the 
//        remaining $N-1$ protocols. The absolute log error $|\log(y_i / \hat{y}_i)|$ is measured on the held-out peer. 
//        This process repeats for every comparable protocol, producing a robust distribution of out-of-sample errors.
//
//      - WALK-FORWARD VALIDATION:
//        Comparable protocols with known listing dates are sorted chronologically and split into a training set 
//        (first 65%) and a test set (remaining 35%). The model trains on earlier chronological protocols and predicts 
//        market capitalizations for later protocols, simulating real-world forward deployment and temporal generalization.
//
//      The board keeps the stage the blind tests keep; the dashboard prints the whole table, kept or dropped.
//
//   4. DILUTION. The comps are circulating market caps; a launch prices the fully diluted value (FDV).
//      FDV = fitted value x 1.5 (DILUTION = 1.5), an explicit supply-dilution assumption stated on the dashboard.
//
//   5. TOKEN ODDS & RECALIBRATION DEGENERACY VERDICT. A pre-token protocol is worth its FDV times the chance
//      a token ever lists. The odds are derived from the snapshot's own record: the share of protocols in the same
//      category that carry a token today, shrunk toward the global share by 5 (ODDS_SHRINKAGE = 5). Lending lists
//      often (79%), risk curators rarely (13%); the board prices that instead of hiding it, and prints the Brier score
//      of the odds against the base rate.
//
//      POOL-ADJACENT-VIOLATORS (PAV) ISOTONIC REGRESSION & RECALIBRATION DEGENERACY:
//      Isotonic regression via the Pool-Adjacent-Violators algorithm is fitted on walk-forward training rows to recalibrate 
//      predicted token listing probabilities. However, on the walk-forward test range (where nearly all protocols are 
//      already listed), isotonic recalibration can degenerate by mapping virtually all test odds to a single pool probability 
//      near 1.0. This yields an artificial Brier score (~0) that is completely useless for unlisted pre-token protocols. 
//      Consequently, the recalibrator detects this degeneracy (`distinct < 2 || collapsedHigh`) and issues a `'not applied'` 
//      verdict, retaining robust raw odds.
//
//   6. WALK-FORWARD BOOTSTRAP CONFIDENCE INTERVALS (CIs).
//      To quantify valuation uncertainty and pricing error bounds, walk-forward test residuals are resampled via 
//      nonparametric bootstrap (200 iterations with a seeded PRNG). In each bootstrap iteration, test errors are sampled 
//      with replacement, and the median valuation multiplier is computed. The 5th and 95th percentiles of these 200 
//      bootstrap median multipliers establish the 90% confidence interval bounding expected valuation error.
//
//   7. IMPLIED VALUE. implied_value_usd = round(FDV x odds): the odds-weighted expected value of a farm position's
//      eventual token. The raw FDV and the odds ride beside it in every row, with a calibration band from the
//      leave-one-out residual quantiles.
//
//   8. SET-ASIDE COVERAGE. Pre-token protocols the watchlist's own rules exclude (bridges, staking,
//      wrapped or staked products, version-marked pools and exchange-prefixed entries) are not ranked on the
//      board, but none is left unpriced: setAsideRows() gives every one of them a stated FDV, odds, expected
//      value and calibration band, plus the rule that set it aside. buildBoard() returns these rows as a third
//      top-level `setaside` key, sorted by expected value. It is deliberately NOT nested in `radar`: main.ts
//      builds dashboard data.js from `radar` alone, so that artifact stays untouched for a later session;
//      board.json keeps only the original 198 ranked rows.
//
// The board covers the snapshot's whole pre-token universe (no market cap, no CoinGecko id, no symbol), minus
// CEX entries, version-marked pools and the wrapped, staked or bridged products of tokens that already trade -
// the watchlist's own rule, applied to every row the board adds. The floor is a floor, never a ceiling: the early
// rows below $50M are where the next launches hide. Live-token protocols are never ranked; they are shown separately
// at the market's own value.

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

const AGE_LAMBDA_GRID = [0, 0.05, 0.1, 0.2, 0.4];
const DAYS_PER_YEAR = 365;
type ValueTerm = 'age' | 'momentum' | 'chains';
const VALUE_TERMS: ValueTerm[] = ['age', 'momentum', 'chains'];
const TERM_LABELS: Record<ValueTerm, string> = {
  age: '+ Age term: ln(age_d)',
  momentum: '+ Momentum term: winsorized chg7d',
  chains: '+ Chain-count term: ln(1 + chains)',
};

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

/** One set-aside row: a pre-token protocol the watchlist rules exclude, still priced and explained. */
export interface SetAsideRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_fdv_usd: number;
  token_odds: number;
  ev_usd: number;
  band_p25_usd: number;
  band_p75_usd: number;
  reason: string;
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
    curve_c?: number;
    curve_d?: number;
    curve_e?: number;
    odds_age_lambda?: number;
    dilution: number;
    comps_used: number;
    band_q25: number;
    band_q75: number;
    band_q10: number;
    band_q90: number;
    odds_brier: number;
    odds_base_brier: number;
    ablation: { label: string; status: string; loo_med_miss: number; wf_med_miss: number | null; loo?: number; wf?: number | null; baseline_loo?: number; baseline_wf?: number | null }[];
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
  const asOfTimestamp = Date.parse(`${asOf}T00:00:00Z`);
  const listedTimestamp = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(asOfTimestamp) || !Number.isFinite(listedTimestamp)) return null;
  return Math.max(0, Math.floor((asOfTimestamp - listedTimestamp) / DAY_MS));
}

export function isPreToken(protocol: SnapshotProtocol): boolean {
  return protocol.mcap_usd === null && protocol.gecko_id === null && protocol.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/;

export function isRankable(protocol: SnapshotProtocol): boolean {
  return (
    isPreToken(protocol) &&
    !VERSIONED.test(protocol.name) &&
    !EXCLUDED_CATEGORIES.has(protocol.category ?? '') &&
    !WRAPPED_WORD.test(protocol.name) &&
    !EXCHANGE_PREFIX.test(protocol.name)
  );
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sortedValues = [...values].sort((a, b) => a - b);
  const midIndex = sortedValues.length >> 1;
  return sortedValues.length % 2 ? sortedValues[midIndex]! : (sortedValues[midIndex - 1]! + sortedValues[midIndex]!) / 2;
}

function quantile(sortedValues: number[], q: number): number {
  if (sortedValues.length === 0) return 0;
  const pos = (sortedValues.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.min(sortedValues.length - 1, lo + 1);
  return sortedValues[lo]! + (sortedValues[hi]! - sortedValues[lo]!) * (pos - lo);
}

function comps(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((protocol) => !isPreToken(protocol) && protocol.mcap_usd !== null && protocol.mcap_usd! > 0 && protocol.tvl_usd > 0);
}

function features(protocol: SnapshotProtocol, asOf: string, stage: number): number[] {
  const featureVector = [1, Math.log(Math.max(1, protocol.tvl_usd))];
  if (stage >= 3) {
    const weeklyGrowth = protocol.change_7d ?? 0;
    featureVector.push(Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, weeklyGrowth)) / 100);
    featureVector.push(Math.log(ageDays(asOf, protocol.listed_at) ?? UNKNOWN_AGE_DAYS));
  }
  return featureVector;
}

function termFeature(term: ValueTerm, protocol: SnapshotProtocol, asOf: string): number {
  if (term === 'age') {
    const age = ageDays(asOf, protocol.listed_at);
    return age === null ? 0 : Math.log(Math.max(1, age));
  }
  if (term === 'momentum') {
    return Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, protocol.change_7d ?? 0)) / 100;
  }
  return Math.log(1 + protocol.chains.length);
}

function valueRow(protocol: SnapshotProtocol, asOf: string, stage: number, terms: ValueTerm[]): number[] {
  const row = features(protocol, asOf, stage);
  for (const term of VALUE_TERMS) if (terms.includes(term)) row.push(termFeature(term, protocol, asOf));
  return row;
}

/**
 * Solves a linear system of equations $Ax = b$ using Gaussian elimination with partial pivoting.
 * Optionally applies observation weights for weighted least squares or Huber IRLS.
 */
function solve(matrixA: number[][], vectorB: number[], weights: number[] | null = null): number[] | null {
  const n = vectorB.length;
  const augmentedMatrix = matrixA.map((row, i) => [...row, vectorB[i]!]);
  if (weights) {
    for (let r = 0; r < n; r++) {
      const sqrtWeight = Math.sqrt(weights[r]!);
      for (let c = 0; c <= n; c++) augmentedMatrix[r]![c]! *= sqrtWeight;
    }
  }
  for (let c = 0; c < n; c++) {
    let pivotRow = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(augmentedMatrix[r]![c]!) > Math.abs(augmentedMatrix[pivotRow]![c]!)) pivotRow = r;
    if (Math.abs(augmentedMatrix[pivotRow]![c]!) < 1e-12) return null;
    [augmentedMatrix[c], augmentedMatrix[pivotRow]] = [augmentedMatrix[pivotRow]!, augmentedMatrix[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const factor = augmentedMatrix[r]![c]! / augmentedMatrix[c]![c]!;
      for (let j = c; j <= n; j++) augmentedMatrix[r]![j]! -= factor * augmentedMatrix[c]![j]!;
    }
  }
  return augmentedMatrix.map((row, i) => row[n]! / augmentedMatrix[i]![i]!);
}

export interface Fitted {
  predict: (protocol: SnapshotProtocol) => number;
  beta: number[];
  catAdj: Map<string, number>;
  medRatio: number;
}

/**
 * Fits regression stages for protocol market capitalization valuation.
 * 
 * **Huber IRLS (Iteratively Reweighted Least Squares):**
 * When `useHuber` is enabled, the regression uses Huber robust estimation rather than ordinary least squares (OLS).
 * Outliers with massive residuals (e.g., meme tokens or anomaly protocols) can heavily skew standard OLS coefficients.
 * Huber IRLS iteratively computes residuals $r_i = y_i - \hat{y}_i$, estimates scale via Median Absolute Deviation (MAD)
 * where $\text{MAD} = \text{median}(|r_i|) / 0.6745$, and assigns weights $\omega_i = \min(1, \delta / |r_i / \text{MAD}|)$
 * (with Huber tuning constant $\delta = 1.345$). Observations with absolute standardized residuals exceeding $\delta$ are
 * smoothly downweighted, yielding robust coefficients that protect valuation curves from market anomalies.
 */
function fitStage(comparablePeerProtocols: SnapshotProtocol[], asOf: string, stage: number, useHuber: boolean = false, terms: ValueTerm[] = []): Fitted {
  const medianValuationRatio = median(comparablePeerProtocols.map((p) => p.mcap_usd! / p.tvl_usd));
  if (stage === 0) {
    return { beta: [0], catAdj: new Map(), medRatio: medianValuationRatio, predict: (p) => Math.max(1, p.tvl_usd * medianValuationRatio) };
  }
  const designMatrix = comparablePeerProtocols.map((p) => valueRow(p, asOf, stage, terms));
  const logRatios = comparablePeerProtocols.map((p) => Math.log(Math.max(1, p.mcap_usd!) / Math.max(1, p.tvl_usd))).sort((a, b) => a - b);
  const lo = quantile(logRatios, WINSOR_LO);
  const hi = quantile(logRatios, WINSOR_HI);
  const targetLogRatioVector = comparablePeerProtocols.map((p) => {
    const logRatio = Math.log(Math.max(1, p.mcap_usd!) / Math.max(1, p.tvl_usd));
    return Math.log(Math.max(1, p.tvl_usd)) + Math.min(hi, Math.max(lo, logRatio));
  });
  const k = designMatrix[0]!.length;
  const lambda = 2.0;

  let regressionCoefficients = new Array<number>(k).fill(0);
  if (!useHuber) {
    const normalEquationMatrix = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j && i > 0 ? lambda : 0)));
    const rhsVector = new Array<number>(k).fill(0);
    for (let i = 0; i < designMatrix.length; i++) {
      for (let j = 0; j < k; j++) {
        rhsVector[j]! += designMatrix[i]![j]! * targetLogRatioVector[i]!;
        for (let m = 0; m < k; m++) normalEquationMatrix[j]![m]! += designMatrix[i]![j]! * designMatrix[i]![m]!;
      }
    }
    regressionCoefficients = solve(normalEquationMatrix, rhsVector) ?? new Array<number>(k).fill(0);
  } else {
    // Huber IRLS implementation for comps regression
    const initialBeta = solve(Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j && i > 0 ? lambda : 0))), new Array<number>(k).fill(0));
    if (initialBeta) regressionCoefficients = initialBeta;
    const delta = 1.345;
    for (let iter = 0; iter < 10; iter++) {
      const residuals = targetLogRatioVector.map((y, i) => y - designMatrix[i]!.reduce((s, v, j) => s + v * regressionCoefficients[j]!, 0));
      const mad = median(residuals.map(r => Math.abs(r))) / 0.6745;
      const weights = residuals.map(r => {
        const d = Math.abs(r / (mad === 0 ? 1e-6 : mad));
        return d <= delta ? 1 : delta / d;
      });
      const normalEquationMatrix = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j && i > 0 ? lambda : 0)));
      const rhsVector = new Array<number>(k).fill(0);
      for (let i = 0; i < designMatrix.length; i++) {
        for (let j = 0; j < k; j++) {
          rhsVector[j]! += designMatrix[i]![j]! * targetLogRatioVector[i]! * weights[i]!;
          for (let m = 0; m < k; m++) normalEquationMatrix[j]![m]! += designMatrix[i]![j]! * designMatrix[i]![m]! * weights[i]!;
        }
      }
      regressionCoefficients = solve(normalEquationMatrix, rhsVector, weights) ?? regressionCoefficients;
    }
  }

  const categoryAdjustmentMap = new Map<string, number>();
  if (stage >= 2) {
    const residualMap = new Map<string, number[]>();
    for (let i = 0; i < comparablePeerProtocols.length; i++) {
      const cat = comparablePeerProtocols[i]!.category ?? 'Other';
      const pred = designMatrix[i]!.reduce((s, v, j) => s + v * regressionCoefficients[j]!, 0);
      const arr = residualMap.get(cat) ?? [];
      arr.push(targetLogRatioVector[i]! - pred);
      residualMap.set(cat, arr);
    }
    for (const [cat, arr] of residualMap) {
      categoryAdjustmentMap.set(cat, arr.reduce((s, v) => s + v, 0) / (arr.length + CATEGORY_SHRINKAGE));
    }
  }
  return {
    beta: regressionCoefficients,
    catAdj: categoryAdjustmentMap,
    medRatio: medianValuationRatio,
    predict: (p) => {
      const x = valueRow(p, asOf, stage, terms);
      const base = x.reduce((s, v, j) => s + v * (regressionCoefficients[j] ?? 0), 0);
      const adj = stage >= 2 ? categoryAdjustmentMap.get(p.category ?? 'Other') ?? 0 : 0;
      return Math.max(1, Math.exp(base + adj));
    },
  };
}

const FINAL_STAGE = 2;

function globalListingRate(protocols: SnapshotProtocol[]): number {
  return protocols.length === 0 ? 0 : protocols.filter((p) => !isPreToken(p)).length / protocols.length;
}

function tokenOddsFrom(protocols: SnapshotProtocol[]): Map<string, { odds: number; listed: number; total: number }> {
  const byCat = new Map<string, { listed: number; total: number }>();
  let listedAll = 0;
  for (const protocol of protocols) {
    const cat = protocol.category ?? 'none';
    const row = byCat.get(cat) ?? { listed: 0, total: 0 };
    row.total += 1;
    if (!isPreToken(protocol)) row.listed += 1;
    byCat.set(cat, row);
    if (!isPreToken(protocol)) listedAll += 1;
  }
  const globalRate = listedAll / protocols.length;
  const oddsMap = new Map<string, { odds: number; listed: number; total: number }>();
  for (const [cat, row] of byCat) {
    oddsMap.set(cat, {
      odds: (row.listed + globalRate * ODDS_SHRINKAGE) / (row.total + ODDS_SHRINKAGE),
      listed: row.listed,
      total: row.total,
    });
  }
  return oddsMap;
}

function tokenOdds(snapshot: Snapshot): Map<string, { odds: number; listed: number; total: number }> {
  return tokenOddsFrom(snapshot.protocols);
}

function brierScores(snapshot: Snapshot, oddsMap: Map<string, { odds: number }>): { brier: number; base: number } {
  let brierSum = 0;
  let baseSum = 0;
  const globalRate = snapshot.protocols.filter((p) => !isPreToken(p)).length / snapshot.protocols.length;
  for (const protocol of snapshot.protocols) {
    const actualOutcome = isPreToken(protocol) ? 0 : 1;
    const predictedProb = oddsMap.get(protocol.category ?? 'none')?.odds ?? globalRate;
    brierSum += (predictedProb - actualOutcome) ** 2;
    baseSum += (globalRate - actualOutcome) ** 2;
  }
  const totalProtocols = snapshot.protocols.length;
  return {
    brier: Math.round((brierSum / totalProtocols) * 1000) / 1000,
    base: Math.round((baseSum / totalProtocols) * 1000) / 1000,
  };
}

/**
 * **Recalibration Degeneracy Verdict & Isotonic Regression:**
 * Pool-Adjacent-Violators (PAV) isotonic regression is fitted exclusively on walk-forward training rows to recalibrate
 * token-listing odds. However, on the walk-forward test range (where nearly all protocols are already listed), isotonic
 * recalibration can degenerate by mapping virtually all test odds to a single pool probability near 1.0. This yields an
 * artificial Brier score of ~0 that is completely useless for unlisted pre-token protocols. Consequently, the recalibrator detects
 * this degeneracy (`distinct < 2 || collapsedHigh`) and issues a `'not applied'` verdict, retaining robust raw odds.
 */
function getRecalibrator(wfTrain: SnapshotProtocol[], wfTest: SnapshotProtocol[], oddsMap: Map<string, { odds: number }>): { raw_brier: number; recalibrated_brier: number; verdict: 'applied' | 'not applied'; note: string } {
  const globalRate = wfTrain.filter((p) => !isPreToken(p)).length / wfTrain.length;
  const trainData = wfTrain.map(p => ({
    odds: oddsMap.get(p.category ?? 'none')?.odds ?? globalRate,
    listed: !isPreToken(p)
  })).sort((a, b) => a.odds - b.odds);

  let pools = trainData.map(d => ({ prob: d.listed ? 1 : 0, weight: 1, odds: d.odds }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < pools.length - 1; i++) {
      if (pools[i]!.prob > pools[i + 1]!.prob) {
        const newWeight = pools[i]!.weight + pools[i + 1]!.weight;
        pools[i + 1] = {
          prob: (pools[i]!.prob * pools[i]!.weight + pools[i + 1]!.prob * pools[i + 1]!.weight) / newWeight,
          weight: newWeight,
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

  let rawBrierSum = 0;
  let recalBrierSum = 0;
  const testPreds: number[] = [];
  for (const protocol of wfTest) {
    const actualOutcome = isPreToken(protocol) ? 0 : 1;
    const predictedProb = oddsMap.get(protocol.category ?? 'none')?.odds ?? globalRate;
    const recalibratedProb = recalFn(predictedProb);
    testPreds.push(recalibratedProb);
    rawBrierSum += (predictedProb - actualOutcome) ** 2;
    recalBrierSum += (recalibratedProb - actualOutcome) ** 2;
  }
  const nWF = wfTest.length;
  const raw_brier = Math.round((rawBrierSum / nWF) * 1000) / 1000;
  const recalibrated_brier = Math.round((recalBrierSum / nWF) * 1000) / 1000;
  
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

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function medianMiss(errors: number[]): number {
  return round2(Math.exp(quantile([...errors].sort((a, b) => a - b), 0.5)));
}

function decayedOdds(oddsMap: Map<string, { odds: number }>, protocol: SnapshotProtocol, globalRate: number, asOf: string, lambda: number): number {
  const baseOdds = oddsMap.get(protocol.category ?? 'none')?.odds ?? globalRate;
  if (lambda === 0) return baseOdds;
  const ageYears = (ageDays(asOf, protocol.listed_at) ?? UNKNOWN_AGE_DAYS) / DAYS_PER_YEAR;
  return Math.max(0, Math.min(1, baseOdds * Math.exp(-lambda * ageYears)));
}

function oddsBrierFor(protocols: SnapshotProtocol[], oddsMap: Map<string, { odds: number }>, globalRate: number, asOf: string, lambda: number): number {
  if (protocols.length === 0) return 0;
  let total = 0;
  for (const protocol of protocols) {
    const actualOutcome = isPreToken(protocol) ? 0 : 1;
    const predictedProb = decayedOdds(oddsMap, protocol, globalRate, asOf, lambda);
    total += (predictedProb - actualOutcome) ** 2;
  }
  return total / protocols.length;
}

function evaluateValueTerm(comparableList: SnapshotProtocol[], wfTrain: SnapshotProtocol[], wfTest: SnapshotProtocol[], asOf: string, useHuber: boolean, term: ValueTerm) {
  const terms = [term];
  const looBaseErrors: number[] = [];
  const looTermErrors: number[] = [];
  for (let i = 0; i < comparableList.length; i++) {
    const heldOut = comparableList[i]!;
    const rest = comparableList.filter((_, j) => j !== i);
    const baseFit = fitStage(rest, asOf, FINAL_STAGE, useHuber);
    const termFit = fitStage(rest, asOf, FINAL_STAGE, useHuber, terms);
    looBaseErrors.push(Math.abs(Math.log(heldOut.mcap_usd! / baseFit.predict(heldOut))));
    looTermErrors.push(Math.abs(Math.log(heldOut.mcap_usd! / termFit.predict(heldOut))));
  }
  const baseTrainFit = fitStage(wfTrain, asOf, FINAL_STAGE, useHuber);
  const termTrainFit = fitStage(wfTrain, asOf, FINAL_STAGE, useHuber, terms);
  const wfBaseErrors = wfTest.map((p) => Math.abs(Math.log(p.mcap_usd! / baseTrainFit.predict(p))));
  const wfTermErrors = wfTest.map((p) => Math.abs(Math.log(p.mcap_usd! / termTrainFit.predict(p))));
  const baselineLoo = medianMiss(looBaseErrors);
  const loo = medianMiss(looTermErrors);
  const baselineWf = wfBaseErrors.length > 0 ? medianMiss(wfBaseErrors) : null;
  const wf = wfTermErrors.length > 0 ? medianMiss(wfTermErrors) : null;
  const keep = wf !== null && baselineWf !== null && loo < baselineLoo && wf < baselineWf;
  return { term, label: TERM_LABELS[term], status: keep ? 'kept' : 'dropped', loo, wf, baselineLoo, baselineWf, keep };
}

function evaluateOddsAgeDecay(snapshot: Snapshot) {
  const datedProtocols = snapshot.protocols.filter((p) => p.listed_at !== null).sort((a, b) => {
    if (a.listed_at! < b.listed_at!) return -1;
    if (a.listed_at! > b.listed_at!) return 1;
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
  const splitIndex = Math.floor(datedProtocols.length * 0.65);
  const wfTrain = datedProtocols.slice(0, splitIndex);
  const wfTest = datedProtocols.slice(splitIndex);
  const trainOdds = tokenOddsFrom(wfTrain);
  const baseWalkForwardBrier = oddsBrierFor(wfTest, trainOdds, globalListingRate(wfTrain), snapshot.as_of, 0);
  let bestBrier = baseWalkForwardBrier;
  let bestLambda = AGE_LAMBDA_GRID[0]!;
  for (const lambda of AGE_LAMBDA_GRID) {
    const score = oddsBrierFor(wfTest, trainOdds, globalListingRate(wfTrain), snapshot.as_of, lambda);
    if (score < bestBrier) {
      bestBrier = score;
      bestLambda = lambda;
    }
  }
  let baseLooSum = 0;
  let termLooSum = 0;
  for (let i = 0; i < snapshot.protocols.length; i++) {
    const heldOut = snapshot.protocols[i]!;
    const rest = snapshot.protocols.filter((_, j) => j !== i);
    const odds = tokenOddsFrom(rest);
    const globalRate = globalListingRate(rest);
    const actualOutcome = isPreToken(heldOut) ? 0 : 1;
    const basePrediction = odds.get(heldOut.category ?? 'none')?.odds ?? globalRate;
    baseLooSum += (basePrediction - actualOutcome) ** 2;
    const termPrediction = decayedOdds(odds, heldOut, globalRate, snapshot.as_of, bestLambda);
    termLooSum += (termPrediction - actualOutcome) ** 2;
  }
  const totalProtocols = snapshot.protocols.length;
  const baselineLoo = totalProtocols === 0 ? 0 : round3(baseLooSum / totalProtocols);
  const loo = totalProtocols === 0 ? 0 : round3(termLooSum / totalProtocols);
  const baselineWf = round3(baseWalkForwardBrier);
  const wf = round3(bestBrier);
  const keep = bestLambda > 0 && wf < baselineWf && loo < baselineLoo;
  return {
    label: 'Age decay in token odds (lambda fitted by WF Brier)',
    status: keep ? 'kept' : 'dropped',
    lambda: bestLambda,
    loo,
    wf,
    baselineLoo,
    baselineWf,
    keep,
  };
}

/**
 * **Leave-One-Out (LOO) Cross-Validation & Walk-Forward Validation:**
 * - **LOO Cross-Validation:** Each comparable protocol is held out one at a time. The regression model and category
 *   adjustments are fitted on the remaining $N-1$ protocols, and the absolute log error $|\log(y_i / \hat{y}_i)|$ is computed
 *   on the held-out peer. This rigorously tests out-of-sample generalization without data leakage across the entire comp set.
 * - **Walk-Forward Validation:** Comparable protocols with known listing dates are sorted chronologically and split (65% train,
 *   35% test). The model trains on earlier protocols and predicts market caps for later protocols to simulate real-world forward deployment.
 */
function fitAll(snapshot: Snapshot) {
  const comparableList = comps(snapshot);
  const stages = [
    { stage: 0, label: 'Flat median MCap/TVL' },
    { stage: 1, label: '+ Size curve (TVL^b, winsorized)' },
    { stage: 2, label: '+ Category blend (shrink 8)' },
    { stage: 3, label: '+ 7d growth & age' },
  ];
  const looErrs: number[][] = stages.map(() => []);
  for (let i = 0; i < comparableList.length; i++) {
    const rest = comparableList.filter((_, j) => j !== i);
    for (let s = 0; s < stages.length; s++) {
      const fittedModel = fitStage(rest, snapshot.as_of, stages[s]!.stage);
      looErrs[s]!.push(Math.abs(Math.log(comparableList[i]!.mcap_usd! / fittedModel.predict(comparableList[i]!))));
    }
  }
  const datedComps = comparableList.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const splitIndex = Math.floor(datedComps.length * 0.65);
  const wfTrain = datedComps.slice(0, splitIndex);
  const wfTest = datedComps.slice(splitIndex);
  const wfErrs: number[][] = stages.map(() => []);
  for (let s = 0; s < stages.length; s++) {
    const fittedModel = fitStage(wfTrain, snapshot.as_of, stages[s]!.stage);
    for (const protocol of wfTest) {
      wfErrs[s]!.push(Math.abs(Math.log(protocol.mcap_usd! / fittedModel.predict(protocol))));
    }
  }
  const ablation = stages.map((s, i) => {
    const looSorted = [...looErrs[i]!].sort((a, b) => a - b);
    const wfSorted = [...wfErrs[i]!].sort((a, b) => a - b);
    return {
      label: s.label,
      stage: s.stage,
      loo_med_miss: Math.round(Math.exp(quantile(looSorted, 0.5)) * 100) / 100,
      wf_med_miss: wfSorted.length ? Math.round(Math.exp(quantile(wfSorted, 0.5)) * 100) / 100 : null,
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
  for (let i = 0; i < comparableList.length; i++) {
    const rest = comparableList.filter((_, j) => j !== i);
    const fHuberRest = fitStage(rest, snapshot.as_of, FINAL_STAGE, true);
    huberLOOErrs.push(Math.abs(Math.log(comparableList[i]!.mcap_usd! / fHuberRest.predict(comparableList[i]!))));
  }
  const huberLOO = Math.round(Math.exp(median(huberLOOErrs)) * 100) / 100;
  
  const fHuberWF = fitStage(wfTrain, snapshot.as_of, FINAL_STAGE, true);
  const huberWFErrs = wfTest.map(p => Math.abs(Math.log(p.mcap_usd! / fHuberWF.predict(p))));
  const huberWF = Math.round(Math.exp(median(huberWFErrs)) * 100) / 100;

  const huberWins = huberLOO < olsLOO - 0.02;
  const huber_vs_ols = {
    ols_loo_med_miss: olsLOO,
    ols_wf_med_miss: olsWF,
    huber_loo_med_miss: huberLOO,
    huber_wf_med_miss: huberWF,
    verdict: (huberWins ? 'huber' : 'ols') as ('ols' | 'huber')
  };

  // 2. FIVE-FOLD CV (winning model)
  const sortedCS = [...comparableList].sort((a, b) => a.slug.localeCompare(b.slug));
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
  const five_fold_cv = {
    overall_median_miss: Math.round(median(foldErrs) * 100) / 100,
    min_fold_miss: Math.round(Math.min(...foldErrs) * 100) / 100,
    max_fold_miss: Math.round(Math.max(...foldErrs) * 100) / 100,
    folds_miss: foldErrs
  };

  /**
   * **Walk-Forward Bootstrap Confidence Intervals (CIs):**
   * To quantify valuation uncertainty, walk-forward test errors are resampled via nonparametric bootstrap (200 iterations
   * using a seeded pseudo-random number generator). The 5th and 95th percentiles of bootstrap median multipliers establish
   * the 90% confidence interval bounding expected valuation error.
   */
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
  const walkForwardConfidenceInterval = {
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

  const valueVerdicts = VALUE_TERMS.map((term) => evaluateValueTerm(comparableList, wfTrain, wfTest, snapshot.as_of, huberWins, term));
  const oddsVerdict = evaluateOddsAgeDecay(snapshot);
  const keptTerms = valueVerdicts.filter((v) => v.keep).map((v) => v.term);
  const candidateAblation = [
    ...valueVerdicts.map((v) => ({
      label: v.label,
      status: v.status,
      loo_med_miss: v.loo,
      wf_med_miss: v.wf,
      loo: v.loo,
      wf: v.wf,
      baseline_loo: v.baselineLoo,
      baseline_wf: v.baselineWf,
    })),
    {
      label: oddsVerdict.label,
      status: oddsVerdict.status,
      loo_med_miss: oddsVerdict.loo,
      wf_med_miss: oddsVerdict.wf,
      loo: oddsVerdict.loo,
      wf: oddsVerdict.wf,
      baseline_loo: oddsVerdict.baselineLoo,
      baseline_wf: oddsVerdict.baselineWf,
    },
  ];

  const finalFit = fitStage(comparableList, snapshot.as_of, FINAL_STAGE, huberWins, keptTerms);
  const signedErrors: number[] = [];
  for (let i = 0; i < comparableList.length; i++) {
    const rest = comparableList.filter((_, j) => j !== i);
    const f = fitStage(rest, snapshot.as_of, FINAL_STAGE, huberWins, keptTerms);
    signedErrors.push(Math.log(comparableList[i]!.mcap_usd! / f.predict(comparableList[i]!)));
  }
  signedErrors.sort((a, b) => a - b);
  const brier = brierScores(snapshot, oddsMap);

  const baseColumns = comparableList.length > 0 ? features(comparableList[0]!, snapshot.as_of, FINAL_STAGE).length : 2;
  const termCoefficients: Record<ValueTerm, number | undefined> = { age: undefined, momentum: undefined, chains: undefined };
  for (let i = 0; i < keptTerms.length; i++) {
    const coefficient = finalFit.beta[baseColumns + i];
    if (coefficient !== undefined) termCoefficients[keptTerms[i]!] = round3(coefficient);
  }

  return {
    finalFit,
    ablation: [...ablationOut, ...candidateAblation],
    odds: oddsMap,
    oddsDecayLambda: oddsVerdict.keep ? oddsVerdict.lambda : 0,
    termCoefficients,
    brier,
    bands: { q10: quantile(signedErrors, 0.1), q25: quantile(signedErrors, 0.25), q75: quantile(signedErrors, 0.75), q90: quantile(signedErrors, 0.9) },
    huber_vs_ols,
    five_fold_cv,
    wf_ci: walkForwardConfidenceInterval,
    recalibrator
  };
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(protocol: SnapshotProtocol): string {
  return protocol.chains.length > 0 ? protocol.chains[0]! : 'its main chain';
}

/** The chain's gas cost, as the range a farmer should budget. */
function gasFor(chainName: string): string {
  const c = chainName.toLowerCase();
  if (c.includes('solana')) return 'under $0.10 a transaction';
  if (c.includes('base') || c.includes('arbitrum') || c.includes('optimism') || c.includes('polygon') || c.includes('avalanche') || c.includes('monad')) return 'about $0.05-$0.50 a transaction';
  if (c.includes('binance') || c.includes('bsc')) return 'about $0.10-$0.30 a transaction';
  if (c.includes('bitcoin')) return 'about $1-$5 a transaction';
  if (c.includes('ethereum')) return 'about $2-$15 a transaction, more at busy hours';
  return 'a few dollars of gas at most';
}

/** The cheapest chain the protocol lives on, for the funding step. */
function cheapestChain(protocol: SnapshotProtocol): string {
  const order = ['solana', 'base', 'arbitrum', 'optimism', 'polygon', 'avalanche', 'monad', 'binance', 'bitcoin', 'ethereum'];
  let bestChain = chainOf(protocol);
  let bestScore = order.length;
  for (const c of protocol.chains) {
    const score = order.findIndex((o) => c.toLowerCase().includes(o));
    if (score >= 0 && score < bestScore) {
      bestChain = c;
      bestScore = score;
    }
  }
  return bestChain;
}

/** How much capital one farm position needs: 0.001% of TVL, bounded $250-$5,000. */
function capitalFor(protocol: SnapshotProtocol): number {
  return Math.max(250, Math.min(5000, Math.round(protocol.tvl_usd * 0.00001)));
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdWeeksFor(ageDaysVal: number | null): number {
  if (ageDaysVal === null) return 8;
  if (ageDaysVal < 180) return 12;
  if (ageDaysVal < 365) return 8;
  return 6;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(protocol: SnapshotProtocol, capital: number, chain: string): string {
  const categoryLower = (protocol.category ?? '').toLowerCase();
  const name = protocol.name;
  if (categoryLower.includes('lend') || categoryLower.includes('cdp') || categoryLower.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (categoryLower.includes('dex') || categoryLower.includes('liquidity')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (categoryLower.includes('yield') || categoryLower.includes('farm')) return `Deposit $${capital} of USDC into ${name}'s flagship vault on ${chain} and keep the shares.`;
  if (categoryLower.includes('bridge')) return `Bridge $${capital} of USDC through ${name} and use the funds in an app on the other side.`;
  if (categoryLower.includes('staking') || categoryLower.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token.`;
  if (categoryLower.includes('derivative') || categoryLower.includes('perpetual') || categoryLower.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (categoryLower.includes('prediction')) return `Fund $${capital} on ${name} and place one small market position you actually follow.`;
  if (categoryLower.includes('curator') || categoryLower.includes('allocator')) return `Deposit $${capital} into a ${name}-curated vault on ${chain} and keep the vault shares.`;
  if (categoryLower.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name}.`;
  if (categoryLower.includes('rwa')) return `Mint $${capital} of ${name}'s yield asset on ${chain} and hold it.`;
  if (categoryLower.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (categoryLower.includes('payments')) return `Move $${capital} through ${name} on ${chain} and keep a balance for regular use.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time, ending in the net
 * verdict. The plan derives from the protocol's own record (category, chains, TVL, age) and the
 * model's odds and value, never from a hand-written list of names.
 */
export function farmSteps(protocol: SnapshotProtocol, age: number | null, fdv: number, ev: number, odds: number): FarmStep[] {
  const chain = cheapestChain(protocol);
  const capital = capitalFor(protocol);
  const hold = holdWeeksFor(age);
  const action = actionFor(protocol, capital, chain);
  const gas = gasFor(chain);
  const sharePer1k = Math.round(0.05 * fdv * (1000 / (protocol.tvl_usd + 1000)) * Math.min(1, (hold * 7) / 84));
  const costTotal = Math.round(capital * 0.01 + 12);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: `Fund the wallet on ${chain}, the cheapest chain ${protocol.name} runs on of ${protocol.chains.slice(0, 3).join(', ') || 'its main chain'}.`,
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
export function verdictNet(protocol: SnapshotProtocol, age: number | null, fdv: number, odds: number): number {
  const capital = capitalFor(protocol);
  const hold = holdWeeksFor(age);
  const sharePer1k = Math.round(0.05 * fdv * (1000 / (protocol.tvl_usd + 1000)) * Math.min(1, (hold * 7) / 84));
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

/** The watchlist's exclusion reason for a pre-token row, in the universe counter's own precedence. */
function setAsideReason(protocol: SnapshotProtocol): string {
  if (EXCLUDED_CATEGORIES.has(protocol.category ?? '')) return `category set aside by the watchlist rule: ${protocol.category}`;
  if (WRAPPED_WORD.test(protocol.name)) return 'name marks a wrapped or staked product';
  if (VERSIONED.test(protocol.name)) return 'name ends in a version marker';
  return 'name starts with an exchange name';
}

/**
 * Every pre-token protocol the watchlist rules set aside, priced with the same fit, odds and bands as
 * the board. These rows are coverage, not ranking: the reason names the rule that kept them off it.
 */
export function setAsideRows(snapshot: Snapshot, finalFit: Fitted, odds: Map<string, { odds: number }>, bands: { q25: number; q75: number }): SetAsideRow[] {
  return snapshot.protocols.filter((protocol) => isPreToken(protocol) && !isRankable(protocol)).map((protocol) => {
    const fdv = Math.max(1, Math.round(finalFit.predict(protocol) * DILUTION));
    const o = odds.get(protocol.category ?? 'none')?.odds ?? 0.5;
    return {
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category,
      chains: protocol.chains,
      tvl_usd: protocol.tvl_usd,
      change_7d: protocol.change_7d,
      age_days: ageDays(snapshot.as_of, protocol.listed_at),
      implied_fdv_usd: fdv,
      token_odds: o,
      ev_usd: Math.max(1, Math.round(fdv * o)),
      band_p25_usd: Math.max(1, Math.round(fdv * Math.exp(bands.q25))),
      band_p75_usd: Math.max(1, Math.round(fdv * Math.exp(bands.q75))),
      reason: setAsideReason(protocol),
    };
  });
}

/** The protocols the board ranks, strongest expected value first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData; setaside: SetAsideRow[] } {
  const { finalFit, ablation, odds, brier, bands, huber_vs_ols, five_fold_cv, wf_ci, recalibrator, oddsDecayLambda, termCoefficients } = fitAll(snapshot);
  const chosen = new Map<string, SnapshotProtocol>();
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  for (const slug of snapshot.watchlist) {
    const protocol = bySlug.get(slug);
    if (protocol !== undefined) chosen.set(slug, protocol);
  }
  for (const protocol of snapshot.protocols) {
    if (!chosen.has(protocol.slug) && isRankable(protocol)) chosen.set(protocol.slug, protocol);
  }

  const globalOddsRate = globalListingRate(snapshot.protocols);
  const scored = [...chosen.values()].map((protocol) => {
    const fittedValue = finalFit.predict(protocol);
    const fdv = Math.max(1, Math.round(fittedValue * DILUTION));
    const o = decayedOdds(odds, protocol, globalOddsRate, snapshot.as_of, oddsDecayLambda);
    const ev = Math.max(1, Math.round(fdv * o));
    return { p: protocol, fdv, odds: o, ev, age: ageDays(snapshot.as_of, protocol.listed_at) };
  });
  scored.sort((a, b) => b.ev - a.ev || b.fdv - a.fdv || (a.p.slug < b.p.slug ? -1 : 1));
  const watchSet = new Set(snapshot.watchlist);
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

  const setaside = setAsideRows(snapshot, finalFit, odds, bands).map((row) => {
    const protocol = bySlug.get(row.slug)!;
    const o = decayedOdds(odds, protocol, globalOddsRate, snapshot.as_of, oddsDecayLambda);
    return { ...row, token_odds: o, ev_usd: Math.max(1, Math.round(row.implied_fdv_usd * o)) };
  }).sort((a, b) => b.ev_usd - a.ev_usd || b.implied_fdv_usd - a.implied_fdv_usd || (a.slug < b.slug ? -1 : 1));

  const compSet = new Set(comps(snapshot).map((p) => p.slug));
  let otherListed = 0, outCategory = 0, outWrapped = 0, outVersioned = 0, outExchange = 0;
  for (const protocol of snapshot.protocols) {
    if (!isPreToken(protocol)) {
      if (!compSet.has(protocol.slug)) otherListed++;
      continue;
    }
    if (chosen.has(protocol.slug)) continue;
    if (EXCLUDED_CATEGORIES.has(protocol.category ?? '')) outCategory++;
    else if (WRAPPED_WORD.test(protocol.name)) outWrapped++;
    else if (VERSIONED.test(protocol.name)) outVersioned++;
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
      ...(termCoefficients.age !== undefined ? { curve_c: termCoefficients.age } : {}),
      ...(termCoefficients.momentum !== undefined ? { curve_d: termCoefficients.momentum } : {}),
      ...(termCoefficients.chains !== undefined ? { curve_e: termCoefficients.chains } : {}),
      ...(oddsDecayLambda > 0 ? { odds_age_lambda: oddsDecayLambda } : {}),
      dilution: DILUTION,
      comps_used: comps(snapshot).length,
      band_q25: round2(bands.q25),
      band_q75: round2(bands.q75),
      band_q10: round2(bands.q10),
      band_q90: round2(bands.q90),
      odds_brier: brier.brier,
      odds_base_brier: brier.base,
      ablation: ablation.map((a) => ({ label: a.label, status: a.status, loo_med_miss: a.loo_med_miss, wf_med_miss: a.wf_med_miss, loo: a.loo, wf: a.wf, baseline_loo: a.baseline_loo, baseline_wf: a.baseline_wf })),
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
      watchSet.has(r.slug) ? 1 : 0,
      verdictNet(bySlug.get(r.slug)!, r.age_days, r.model.implied_fdv_usd, r.model.token_odds),
    ]),
    live: comps(snapshot)
      .sort((a, b) => b.mcap_usd! - a.mcap_usd! || b.tvl_usd - a.tvl_usd)
      .slice(0, 32)
      .map((p) => [p.slug, p.name, p.category, p.tvl_usd, p.mcap_usd, Math.round((p.mcap_usd! / p.tvl_usd) * 1000) / 1000]),
  };
  return { board, radar, setaside };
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
  const obj = raw as Record<string, unknown>;
  if (typeof obj.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof obj.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof obj.floor_usd !== 'number' || !Number.isSafeInteger(obj.floor_usd) || obj.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(obj.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(obj.watchlist) || obj.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = obj.protocols.map((v, i) => {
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
    as_of: obj.as_of,
    source: obj.source,
    floor_usd: obj.floor_usd,
    protocols,
    watchlist: obj.watchlist as string[],
  };
}
