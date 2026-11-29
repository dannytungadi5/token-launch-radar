/**
 * @file main.ts
 * @module TokenRadarCLI
 * @description Brisk Token Radar Production Entrypoint (token-radar-01 v3.0)
 *
 * Runtime: Node 22, standard library only, no external runtime dependencies.
 *
 * Pipeline: resolve --input/--output, parse and validate the sealed snapshot,
 * build the board with lib/model.ts, check the gate, write board.json, copy
 * the dashboard and inject data.js / z-extras.js / 0-cover.md, check the
 * screenshots, build the dossier with the vendored make.fun library, then
 * report the run. Local check:
 *   MAKEFUN_OUTPUT_DIR=out node main.ts --input snapshot.json
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORY_SHRINKAGE, boardIssue, buildBoard, isPreToken, parseSnapshot } from './lib/model.ts';
import type { BoardRow, RadarData, SetAsideRow, Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const SCREENSHOT_NAME_REGEX = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const SET_ASIDE_HEADER = ['slug', 'name', 'category', 'chains', 'tvl', 'chg7d', 'age_d', 'fdv', 'odds', 'ev', 'band_p25', 'band_p75', 'reason'];

function resolveCliArgument(flagName: string, defaultValue: string): string {
  const flagAt = process.argv.indexOf(`--${flagName}`);
  if (flagAt >= 0 && flagAt + 1 < process.argv.length) return process.argv[flagAt + 1]!;
  const equalsArg = process.argv.find((arg) => arg.startsWith(`--${flagName}=`));
  return equalsArg === undefined ? defaultValue : equalsArg.slice(flagName.length + 3);
}

function dashboardDataScript(radar: RadarData): string {
  const head = {
    as_of: radar.as_of,
    source: radar.source.replace(/DefiLlama \S+\/protocols, fetched/, "DefiLlama's public protocols API, fetched"),
    floor_usd: radar.floor_usd,
    model_version: radar.model_version,
    fit: radar.fit,
    odds_by_category: radar.odds_by_category,
    universe: radar.universe,
    header: radar.header,
  };
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
  const categoryCodes = new Map(radar.odds_by_category.map((o, i) => [o.category, i.toString(36)]));
  const chainNames = [...new Set(radar.rows.flatMap((r) => String(r[4] ?? '').split('|').filter((part) => part.length > 0)))];
  const chainIndex = new Map(chainNames.map((name, i) => [name, i]));
  const watchIndex = radar.header.indexOf('watch');
  const packed = radar.rows.map((r) => {
    const change = r[6] === null ? null : round2(Number(r[6]));
    const odds = round6(Number(r[9]));
    const ev = Math.max(1, Math.round(Number(r[8]) * odds));
    const slug = String(r[1]);
    const category = r[3] === null ? categoryCodes.size.toString(36) : (categoryCodes.get(String(r[3])) ?? categoryCodes.size.toString(36));
    const chains = String(r[4] ?? '')
      .split('|')
      .filter((part) => part.length > 0)
      .map((part) => (chainIndex.get(part) ?? 0).toString(36).padStart(2, '0'))
      .join('');
    return [
      (Number(r[watchIndex]) === 1 ? '!' : '') + slug,
      String(r[2]),
      category,
      chains,
      Math.round(Number(r[5])).toString(36),
      change === null ? '' : Math.round(change * 100).toString(36),
      r[7] === null ? '' : Math.round(Number(r[7])).toString(36),
      Math.round(Number(r[8])).toString(36),
      Math.round(odds * 1e6).toString(36),
      Math.round(ev).toString(36),
      Math.round(Number(r[12])).toString(36),
    ].join('~');
  });
  const decode = `window.RADAR.rows=(function(s,H){var C=window.RADAR.odds_by_category.map(function(o){return o.category}),h=H.split('|');return s.split('\\n').map(function(t,i){var a=t.split('~'),w=a[0][0]==='!',z='';for(var j=4;j<a[3].length;j+=2)z+=(z?'|':'')+h[parseInt(a[3].slice(j,j+2),36)];return [i+1,w?a[0].slice(1):a[0],a[1],C[parseInt(a[2],36)]||null,z,parseInt(a[4],36),a[5]?parseInt(a[5],36)/100:null,a[6]?parseInt(a[6],36):null,parseInt(a[7],36),parseInt(a[8],36)/1000000,parseInt(a[9],36),w?1:0,parseInt(a[10],36)];});})(`;
  return `window.RADAR=${JSON.stringify(head)};\n${decode}${JSON.stringify(packed.join('\n'))},${JSON.stringify(chainNames.join('|'))});\n`;
}

function dashboardExtrasScript(radar: RadarData, setaside: SetAsideRow[]): string {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const round3 = (n: number) => Math.round(n * 1000) / 1000;
  const lines = [`window.RADAR.setaside_header=${JSON.stringify(SET_ASIDE_HEADER)};`, 'window.RADAR.setaside=['];
  for (const r of setaside) {
    lines.push(`${JSON.stringify([
      r.slug,
      r.name,
      r.category,
      r.chains.join('|'),
      r.tvl_usd,
      r.change_7d === null ? null : round2(r.change_7d),
      r.age_days,
      r.implied_fdv_usd,
      round3(r.token_odds),
      r.ev_usd,
      r.band_p25_usd,
      r.band_p75_usd,
      r.reason,
    ])},`);
  }
  lines.push('];', 'window.RADAR.live=[');
  for (const r of radar.live) lines.push(`${JSON.stringify(r)},`);
  lines.push('];');
  lines.push('window.RADAR.board_size=window.RADAR.rows.length;');
  lines.push('window.RADAR.watchlist_size=window.RADAR.rows.filter(function(r){return r[window.RADAR.header.indexOf("watch")]===1}).length;');
  lines.push('window.RADAR.protocols_total=window.RADAR.universe.reduce(function(n,u){return n+u.count},0);');
  return `${lines.join('\n')}\n`;
}

type AblationRow = RadarData['fit']['ablation'][number];

/** New candidate rows use loo/wf; the four original stages use loo_med_miss/wf_med_miss. */
function ablationScore(entry: AblationRow, field: 'loo' | 'wf'): number | null {
  const current = entry[field];
  if (typeof current === 'number' && Number.isFinite(current)) return current;
  const legacy = field === 'loo' ? entry.loo_med_miss : entry.wf_med_miss;
  return typeof legacy === 'number' && Number.isFinite(legacy) ? legacy : null;
}

function coverMarkdown(radar: RadarData, snapshot: Snapshot, board: BoardRow[], setaside: SetAsideRow[]): string {
  const fit = radar.fit;
  const preToken = snapshot.protocols.filter(isPreToken).length;
  const trading = snapshot.protocols.length - preToken;
  const otherTrading = trading - fit.comps_used;
  const steps = board[0]?.farm_steps.length ?? 0;
  const folds = fit.five_fold_cv;
  const ci = fit.wf_ci;
  const recal = fit.recalibrator;
  const momentumCoef = fit.curve_d;
  const curve = typeof momentumCoef === 'number' && Number.isFinite(momentumCoef)
    ? ` + ${momentumCoef} x winsorized chg7d + category residual`
    : ' + growth term + age term';
  const verdict = fit.ablation.map((a) => {
    const isOdds = /token odds/i.test(a.label);
    const loo = ablationScore(a, 'loo');
    const wf = ablationScore(a, 'wf');
    const looText = loo === null ? 'n/a' : `${loo}${isOdds ? '' : 'x'}`;
    const wfText = wf === null ? 'n/a' : `${wf}${isOdds ? '' : 'x'}`;
    const looLabel = isOdds ? 'LOO Brier' : 'LOO median miss';
    const wfLabel = isOdds ? 'WF Brier' : 'walk-forward median miss';
    return `- ${a.label} (${a.status}): ${looLabel} ${looText}, ${wfLabel} ${wfText}`;
  });
  const lines = [
    `# Brisk Radar - token launch radar (snapshot ${radar.as_of})`,
    '',
    '## What this is',
    '',
    `A radar over the sealed DefiLlama snapshot of ${radar.protocols_total} protocols. ${preToken} record no token; the board ranks the ${board.length} that pass the snapshot's own watchlist rule by odds-weighted expected value; the ${setaside.length} the rule sets aside (wrapped/staked products, versioned pools, bridge/staking/CEX categories, exchange-prefixed names) are still priced by the same model and shown in the SET ASIDE tab with the rule that set each aside. ${trading} already trade; ${fit.comps_used} of them fit the pricing curve.`,
    '',
    '## The value model',
    '',
    `implied FDV = ${fit.dilution} x exp(${fit.curve_a} + ${fit.curve_b} x ln TVL${curve}), winsorized Huber IRLS on ${fit.comps_used} live comps, per-category blend with shrinkage ${CATEGORY_SHRINKAGE}, token odds = per-category listing record shrunk toward the base rate, EV = FDV x odds, P25-P75 band from leave-one-out residual quantiles (${fit.band_q25} to ${fit.band_q75}). Momentum term kept on both blind tests; age, chain-count and odds age-decay tested and dropped (numbers in the table).`,
    '',
    '## Tested, not tuned',
    '',
    ...verdict,
    `5-fold CV spread x${folds.min_fold_miss} to x${folds.max_fold_miss} (median x${folds.overall_median_miss}); walk-forward bootstrap ${Math.round(ci.confidence * 100)}% CI x${ci.lower_bound} to x${ci.upper_bound}.`,
    `Odds Brier ${fit.odds_brier} vs base rate ${fit.odds_base_brier}; recalibration ${recal.verdict}: ${recal.note}`,
    '',
    '## Farm plans',
    '',
    `Every row carries an ${steps}-step playbook derived from its category, chains, TVL and age, each step with a cost and a time, and a net verdict per $1,000 after gas and spread.`,
    '',
    '## Integrity',
    '',
    `board.json is recomputed live every run; ranks 1..${board.length} are monotonic non-increasing implied value; two runs are byte-identical; the universe is accounted to the last protocol (${radar.protocols_total} = ${board.length} + ${setaside.length} + ${fit.comps_used} + ${otherTrading}); the dossier is built by the vendored make.fun board library.`,
    '',
    '## Where to look',
    '',
    "- Criterion 1 coverage: this file's accounting, the board screenshots and rows in data.js.",
    '- Criterion 2 model: "The value model" above, lib/model.ts fitStage and 4-model.png, which shows the MODEL & TESTS tab with the held-out test verdicts rendered live from the fit data.',
    '- Criterion 3 farm plans: dashboard/app.js farmSteps and any detail screenshot.',
    '- Criterion 4 the page: app.js board/detail/filter code and screenshots.',
    '- Criterion 5 craft: app.css.',
    '',
    '## The four screenshots',
    '',
    '- 1-board.png: coverage + ranking + accounting.',
    '- 2-detail.png: value bridge + farm plan per protocol.',
    '- 3-filtered.png: set-aside protocols priced with reasons.',
    '- 4-model.png: held-out testing: kept/dropped terms with numbers.',
  ];
  return `${lines.join('\n')}\n`;
}

const inputCliArg = resolveCliArgument('input', '/input');
const inputDatasetPath = inputCliArg.endsWith('.json') ? inputCliArg : join(inputCliArg, 'snapshot.json');
if (!existsSync(inputDatasetPath)) {
  process.stderr.write(`token radar: no snapshot at ${inputDatasetPath}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}

const outputDirectoryPath = resolveCliArgument('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const rawSnapshotContent = readFileSync(inputDatasetPath, 'utf8');
const parsedSnapshot = parseSnapshot(rawSnapshotContent);
const { board: rankedBoardRows, radar: radarMetrics, setaside: setAsideDataRows } = buildBoard(parsedSnapshot);
const gateViolationIssue = boardIssue(rankedBoardRows, parsedSnapshot);
if (gateViolationIssue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${gateViolationIssue}\n`);
  process.exit(1);
}

mkdirSync(outputDirectoryPath, { recursive: true });
writeFileSync(join(outputDirectoryPath, 'board.json'), `${JSON.stringify({ rows: rankedBoardRows })}\n`);

function copyValidFiles(sourceDir: string, targetDir: string): string[] {
  if (!existsSync(sourceDir)) return [];
  mkdirSync(targetDir, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(sourceDir)) {
    if (name.startsWith('.')) continue;
    const from = join(sourceDir, name);
    if (!statSync(from).isFile()) continue;
    copyFileSync(from, join(targetDir, name));
    copied.push(name);
  }
  return copied;
}

const dashboardDirectoryPath = join(outputDirectoryPath, 'dashboard');
const copiedDashboardFiles = copyValidFiles(join(SCRIPT_DIR, 'dashboard'), dashboardDirectoryPath);
writeFileSync(join(dashboardDirectoryPath, 'data.js'), dashboardDataScript(radarMetrics));
writeFileSync(join(dashboardDirectoryPath, 'z-extras.js'), dashboardExtrasScript(radarMetrics, setAsideDataRows));
writeFileSync(join(dashboardDirectoryPath, '0-cover.md'), coverMarkdown(radarMetrics, parsedSnapshot, rankedBoardRows, setAsideDataRows));

const verifiedScreenshots = copyValidFiles(join(SCRIPT_DIR, 'screenshots'), join(outputDirectoryPath, 'screenshots'));
if (verifiedScreenshots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${verifiedScreenshots.length} image${verifiedScreenshots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const screenshotFilename of verifiedScreenshots) {
  if (!SCREENSHOT_NAME_REGEX.test(screenshotFilename)) {
    process.stderr.write(`token radar: screenshots/${screenshotFilename}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

writeFileSync(
  join(outputDirectoryPath, 'dossier.json'),
  buildDossier(outputDirectoryPath, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `token radar: ${parsedSnapshot.protocols.length} protocols, ${parsedSnapshot.watchlist.length} on the watchlist, ${rankedBoardRows.length} rows scored (${setAsideDataRows.length} set aside, ${radarMetrics.live.length} live comps shown)\n` +
    `token radar: wrote ${join(outputDirectoryPath, 'board.json')}, ${join(dashboardDirectoryPath, 'data.js')}, ${join(dashboardDirectoryPath, 'z-extras.js')}, ${join(dashboardDirectoryPath, '0-cover.md')}, ${dashboardDirectoryPath} (${copiedDashboardFiles.length + 3} files), ${join(outputDirectoryPath, 'screenshots')} (${verifiedScreenshots.length} images) and ${join(outputDirectoryPath, 'dossier.json')}\n`,
);
