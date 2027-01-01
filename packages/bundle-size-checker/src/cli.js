// @ts-check

import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import yargs from 'yargs';
import { Piscina } from 'piscina';
import micromatch from 'micromatch';
import envCi from 'env-ci';
import { pathToFileURL } from 'node:url';
import chalk from 'chalk';
import { loadConfig } from './configLoader.js';
import { uploadSnapshot } from './uploadSnapshot.js';
import { syncPrComment } from './syncPrComment.js';
import { compareSnapshots, formatComparison } from './compareSnapshots.js';

/**
 * @typedef {import('./types.js').CommandLineArgs} CommandLineArgs
 * @typedef {import('./types.js').NormalizedBundleSizeCheckerConfig} NormalizedBundleSizeCheckerConfig
 * @typedef {import('./types.js').SizeSnapshotEntry} SizeSnapshotEntry
 * @typedef {import('./types.js').CompareArgs} CompareArgs
 */

/**
 */
function getCiInfo() {
  const ciInfo = envCi();
  if (!ciInfo.isCi) {
    return null;
  }
  switch (ciInfo.name) {
    case 'CircleCI':
      return ciInfo;
    default:
      throw new Error(`Unsupported CI environment: ${ciInfo.name}`);
  }
}

// Default concurrency is set to the number of available CPU cores
const DEFAULT_CONCURRENCY = os.availableParallelism();

const rootDir = process.cwd();

/**
 * creates size snapshot for every bundle
 * @param {CommandLineArgs} args
 * @param {NormalizedBundleSizeCheckerConfig} config - The loaded configuration
 * @returns {Promise<Array<[string, SizeSnapshotEntry]>>}
 */
async function getBundleSizes(args, config) {
  const worker = new Piscina({
    filename: new URL('./worker.js', import.meta.url).href,
    maxThreads: args.concurrency || DEFAULT_CONCURRENCY,
  });
  // Clean and recreate the build directory
  const buildDir = path.join(rootDir, 'build');
  await fs.rm(buildDir, { recursive: true, force: true });
  await fs.mkdir(buildDir, { recursive: true });

  if (
    !config ||
    !config.entrypoints ||
    !Array.isArray(config.entrypoints) ||
    config.entrypoints.length === 0
  ) {
    throw new Error(
      'No valid configuration found. Create a bundle-size-checker.config.js or bundle-size-checker.config.mjs file with entrypoints array.',
    );
  }

  // Apply filters if provided
  let validEntries = config.entrypoints;
  const filter = args.filter;
  if (filter && filter.length > 0) {
    validEntries = config.entrypoints.filter((entry) => {
      return filter.some((pattern) => {
        if (pattern.includes('*') || pattern.includes('?') || pattern.includes('[')) {
          return micromatch.isMatch(entry.id, pattern, { nocase: true });
        }
        return entry.id.toLowerCase().includes(pattern.toLowerCase());
      });
    });

    if (validEntries.length === 0) {
      console.warn('Warning: No entries match the provided filter pattern(s).');
    }
  }

  const sizeArrays = await Promise.all(
    validEntries.map((entry, index) =>
      worker.run({ entry, args, index, total: validEntries.length, replace: config.replace }),
    ),
  );

  return sizeArrays.flat();
}

/**
 * Main runner function
 * @param {CommandLineArgs} argv - Command line arguments
 */
async function run(argv) {
  const { output, concurrency } = argv;

  const snapshotDestPath = output ? path.resolve(output) : path.join(rootDir, 'size-snapshot.json');

  const config = await loadConfig(rootDir);

  // eslint-disable-next-line no-console
  console.log(`Starting bundle size snapshot creation with ${concurrency} workers...`);

  const bundleSizes = await getBundleSizes(argv, config);
  // Get tracked bundles from config
  const trackedBundles = config.entrypoints
    .filter((entry) => entry.track === true)
    .map((entry) => entry.id);

  const sortedBundleSizes = Object.fromEntries(
    bundleSizes.sort((a, b) => a[0].localeCompare(b[0])),
  );

  // Add metadata with tracked bundles to the snapshot
  if (trackedBundles.length > 0) {
    // eslint-disable-next-line no-underscore-dangle
    sortedBundleSizes._metadata = /** @type {any} */ ({ trackedBundles });
  }

  // Ensure output directory exists
  await fs.mkdir(path.dirname(snapshotDestPath), { recursive: true });
  await fs.writeFile(snapshotDestPath, JSON.stringify(sortedBundleSizes, null, 2));

  // eslint-disable-next-line no-console
  console.log(
    `Bundle size snapshot written to ${chalk.underline(pathToFileURL(snapshotDestPath))}`,
  );

  if (argv.upload === false) {
    return;
  }

  // Upload the snapshot if upload configuration is provided and not null
  if (config && config.upload) {
    try {
      // eslint-disable-next-line no-console
      console.log(`Uploading bundle size snapshot via dashboard API at ${config.upload.apiUrl}...`);
      const { key } = await uploadSnapshot(snapshotDestPath, config.upload);
      // eslint-disable-next-line no-console
      console.log(`Bundle size snapshot uploaded to S3 with key: ${key}`);
    } catch (/** @type {any} */ error) {
      console.error('Failed to upload bundle size snapshot:', error.message);
      // Exit with error code to indicate failure
      process.exit(1);
    }
  } else {
    // eslint-disable-next-line no-console
    console.log('No upload configuration provided, skipping upload.');
  }

  // Post final PR comment via dashboard API if enabled and in CI environment.
  // The server resolves the associated PR from OIDC claims — if no PR exists
  // for this branch, the server returns a no-op response.
  if (config && config.comment) {
    const ciInfo = getCiInfo();

    if (!ciInfo) {
      // eslint-disable-next-line no-console
      console.log('Not in a CI environment, skipping PR comment.');
      return;
    }

    if (!ciInfo.slug) {
      throw new Error('PR commenting enabled but repository information missing in CI build');
    }

    if (!config.upload) {
      throw new Error('PR commenting requires upload configuration to determine the API URL');
    }

    // eslint-disable-next-line no-console
    console.log('Syncing PR comment via dashboard API...');

    const result = await syncPrComment(ciInfo.slug);

    // eslint-disable-next-line no-console
    console.log(
      result.skipped ? 'No open PR found for this branch, skipping.' : 'PR comment synced.',
    );
  }
}

/**
 * Compares two snapshots and exits with code 1 when they fail the size check.
 * @param {CompareArgs} argv - Command line arguments
 */
async function runCompare(argv) {
  const { base, head, json } = argv;
  const [baseSnapshot, headSnapshot] = await Promise.all(
    [base, head].map(async (file) => JSON.parse(await fs.readFile(file, 'utf8'))),
  );
  const comparison = compareSnapshots(baseSnapshot, headSnapshot, {
    minSaving: argv['min-saving'],
    maxGrowth: argv['max-growth'],
  });
  // eslint-disable-next-line no-console
  console.log(json ? JSON.stringify(comparison, null, 2) : formatComparison(comparison));
  if (!comparison.passed) {
    process.exitCode = 1;
  }
}

yargs(process.argv.slice(2))
  .command(
    /** @type {import('yargs').CommandModule<{}, CommandLineArgs>} */ ({
      command: '$0',
      describe: 'Saves a size snapshot in size-snapshot.json',
      builder: (cmdYargs) => {
        return cmdYargs
          .option('analyze', {
            default: false,
            describe:
              'Creates a treemap.html and a modules.json for each bundle, in its folder under build/.',
            type: 'boolean',
          })
          .option('verbose', {
            default: false,
            describe: 'Show more detailed information during compilation.',
            type: 'boolean',
          })
          .option('debug', {
            default: false,
            describe:
              'Build with readable output (no name mangling or whitespace collapse, but still tree-shake).',
            type: 'boolean',
          })
          .option('output', {
            alias: 'o',
            describe:
              'Path to output the size snapshot JSON file (defaults to size-snapshot.json in current directory).',
            type: 'string',
          })
          .option('filter', {
            alias: 'F',
            describe: 'Filter entry points by glob pattern(s) applied to their IDs',
            type: 'array',
          })
          .option('concurrency', {
            alias: 'c',
            describe: 'Number of workers to use for parallel processing',
            type: 'number',
            default: DEFAULT_CONCURRENCY,
          })
          .option('upload', {
            default: true,
            describe:
              'Upload the snapshot and sync the PR comment when the config enables them. Use --no-upload to only measure.',
            type: 'boolean',
          });
      },
      handler: run,
    }),
  )
  .command(
    /** @type {import('yargs').CommandModule<{}, CompareArgs>} */ ({
      command: 'compare <base> <head>',
      describe: 'Checks that the head snapshot is a bundle size saving over the base snapshot',
      builder: (cmdYargs) => {
        return cmdYargs
          .positional('base', {
            describe: 'Snapshot before the change',
            type: 'string',
            demandOption: true,
          })
          .positional('head', {
            describe: 'Snapshot after the change',
            type: 'string',
            demandOption: true,
          })
          .option('min-saving', {
            default: 100,
            describe: 'Gzipped bytes that at least one entry must save',
            type: 'number',
          })
          .option('max-growth', {
            default: 0.1,
            describe: 'Largest growth allowed in any entry, as a share of the largest saving',
            type: 'number',
          })
          .option('json', {
            default: false,
            describe: 'Print the comparison as JSON',
            type: 'boolean',
          });
      },
      handler: runCompare,
    }),
  )
  .help()
  .strict(true)
  .version(false)
  .parse();
