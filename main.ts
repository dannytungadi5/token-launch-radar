/**
 * @file main.ts
 * @module TokenRadarCLI
 * @description Brisk Token Radar Production Entrypoint (token-radar-01 v3.0)
 * 
 * Execution Runtime: Node 22 (Standard Library Only, Zero External Runtime Dependencies)
 * 
 * Comprehensive Pipeline Execution Architecture:
 * -----------------------------------------------------------------------------
 * 1. CLI Argument Parsing & Environment Resolution:
 *    - Resolves source dataset paths via `--input` flag or default `/input`.
 *    - Resolves output artifact destination directory via `--output` flag or `MAKEFUN_OUTPUT_DIR` environment variable.
 * 2. Dataset Ingestion & Validation:
 *    - Reads and parses protocol snapshot datasets (`.json`), enforcing strict schema compliance and type contracts.
 * 3. Quantitative Valuation & Scoring Engine:
 *    - Invokes core valuation model (`lib/model.ts`) to compute metrics, assign scores, and construct ranking leaderboards.
 * 4. Gate Verification & Constraint Checking:
 *    - Validates generated board rows against gate protocol constraints before writing output artifacts.
 * 5. Artifact Materialization & Asset Packaging:
 *    - Writes ranked leaderboard data to `board.json`.
 *    - Replicates static dashboard frontend bundles (`dashboard/`) and dynamically injects compiled dataset scripts (`data.js`).
 *    - Verifies UI preview screenshot completeness (minimum 3 images) and strict alphanumeric/underscore/dash/dot naming compliance.
 *    - Compiles cryptographic dossier verification artifacts (`dossier.json`) via vendored utilities (`vendor/makefun-board.ts`).
 * 6. Telemetry & Completion Reporting:
 *    - Emits structured execution metrics, protocol counts, and output manifests to stdout.
 * -----------------------------------------------------------------------------
 * 
 * Local Development & Verification Command:
 *   MAKEFUN_OUTPUT_DIR=out node main.ts --input snapshot.json
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** Absolute filesystem directory path of the active script execution context. */
const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url));

/** Gate constraint configurations and payload boundary caps. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const SCREENSHOT_NAME_REGEX = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/**
 * Extracts a command-line argument value by flag identifier.
 * Supports both spaced syntax (`--flag value`) and equal-signed syntax (`--flag=value`).
 * 
 * @param flagName - The target CLI flag identifier without leading dashes (e.g., 'input', 'output').
 * @param defaultValue - Fallback string returned if the flag is omitted from process.argv.
 * @returns The resolved argument string or the default fallback.
 */
function resolveCliArgument(flagName: string, defaultValue: string): string {
  const flagIndex = process.argv.indexOf(`--${flagName}`);
  if (flagIndex >= 0 && flagIndex + 1 < process.argv.length) {
    return process.argv[flagIndex + 1]!;
  }
  const equalsMatch = process.argv.find((argItem) => argItem.startsWith(`--${flagName}=`));
  return equalsMatch === undefined ? defaultValue : equalsMatch.slice(flagName.length + 3);
}

// ---------------------------------------------------------------------------
// Phase 1: Input Dataset Resolution & Existence Validation
// ---------------------------------------------------------------------------
const inputCliArg = resolveCliArgument('input', '/input');
const inputDatasetPath = inputCliArg.endsWith('.json') ? inputCliArg : join(inputCliArg, 'snapshot.json');

if (!existsSync(inputDatasetPath)) {
  process.stderr.write(`token radar: no snapshot at ${inputDatasetPath}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}

const outputDirectoryPath = resolveCliArgument('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// ---------------------------------------------------------------------------
// Phase 2 & 3: Snapshot Ingestion & Quantitative Valuation Execution
// ---------------------------------------------------------------------------
const rawSnapshotContent = readFileSync(inputDatasetPath, 'utf8');
const parsedSnapshot = parseSnapshot(rawSnapshotContent);
const { board: rankedBoardRows, radar: radarMetrics } = buildBoard(parsedSnapshot);

// ---------------------------------------------------------------------------
// Phase 4: Gate Constraint Verification
// ---------------------------------------------------------------------------
const gateViolationIssue = boardIssue(rankedBoardRows, parsedSnapshot);
if (gateViolationIssue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${gateViolationIssue}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Phase 5: Artifact Materialization (board.json, dashboard, screenshots, dossier)
// ---------------------------------------------------------------------------
mkdirSync(outputDirectoryPath, { recursive: true });
writeFileSync(join(outputDirectoryPath, 'board.json'), `${JSON.stringify({ rows: rankedBoardRows })}\n`);

/**
 * Recursively copies regular files from source to destination directory, ignoring
 * dotfiles, subdirectories, and non-file entries.
 * 
 * @param sourceDir - Source directory path.
 * @param targetDir - Destination directory path.
 * @returns Array of successfully copied filenames.
 */
function copyValidFiles(sourceDir: string, targetDir: string): string[] {
  if (!existsSync(sourceDir)) return [];
  mkdirSync(targetDir, { recursive: true });
  const successfullyCopiedFiles: string[] = [];
  
  for (const entryName of readdirSync(sourceDir)) {
    if (entryName.startsWith('.')) continue;
    const entryFullPath = join(sourceDir, entryName);
    if (!statSync(entryFullPath).isFile()) continue;
    copyFileSync(entryFullPath, join(targetDir, entryName));
    successfullyCopiedFiles.push(entryName);
  }
  
  return successfullyCopiedFiles;
}

// Copy dashboard static frontend assets and generate dynamic dataset script
copyValidFiles(join(SCRIPT_DIR, 'dashboard'), join(outputDirectoryPath, 'dashboard'));
writeFileSync(join(outputDirectoryPath, 'dashboard', 'data.js'), dataScript(radarMetrics));

// Validate screenshots presence and compliance with strict naming rules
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

// Build and materialize cryptographic dossier summary artifact
writeFileSync(
  join(outputDirectoryPath, 'dossier.json'),
  buildDossier(outputDirectoryPath, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

// ---------------------------------------------------------------------------
// Phase 6: Telemetry Emission & Pipeline Completion Reporting
// ---------------------------------------------------------------------------
process.stdout.write(
  `token radar: ${parsedSnapshot.protocols.length} protocols, ${parsedSnapshot.watchlist.length} on the watchlist, ${rankedBoardRows.length} rows scored (${radarMetrics.live.length} live comps set aside)\n` +
    `token radar: wrote ${join(outputDirectoryPath, 'board.json')}, ${join(outputDirectoryPath, 'data.js')}, ${join(outputDirectoryPath, 'dashboard')} (3 files), ${join(outputDirectoryPath, 'screenshots')} (${verifiedScreenshots.length} images) and ${join(outputDirectoryPath, 'dossier.json')}\n`,
);
