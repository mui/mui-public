import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { satisfies, valid, validRange } from 'semver';
import { checkWorkflow } from '../utils/checkWorkflow.mjs';

/**
 * @typedef {{ files: string[], 'unreleased-action-prefix': string[] }} Args
 */

export default /** @type {import('yargs').CommandModule<{}, Args>} */ ({
  command: 'check-workflows [files..]',
  describe: 'Validate action pins, release comments and CI toolchain versions.',
  builder(yargs) {
    return yargs
      .positional('files', {
        type: 'string',
        array: true,
        default: [],
        describe:
          'YAML files to check; defaults to tracked GitHub Actions and CircleCI configuration.',
      })
      .option('unreleased-action-prefix', {
        type: 'string',
        array: true,
        default: [],
        describe:
          'Allow actions under this prefix to omit release-tag comments; commit SHAs remain required.',
      });
  },
  handler(args) {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    const pnpmVersion = /^pnpm@([^+]+)/.exec(pkg.packageManager ?? '')?.[1];
    const nodeRange = pkg.engines?.node;

    if (!pnpmVersion || !valid(pnpmVersion)) {
      throw new Error('Set packageManager to pnpm@<full version> before checking workflows.');
    }

    if (typeof nodeRange !== 'string' || !validRange(nodeRange)) {
      throw new Error('Declare engines.node as a supported Node.js semver range.');
    }

    const paths = args.files.length
      ? args.files
      : execFileSync(
          'git',
          ['ls-files', '-z', '.github/**/*.yml', '.github/**/*.yaml', '.circleci/config.yml'],
          { encoding: 'utf8' },
        )
          .split('\0')
          .filter(Boolean);

    const failures = paths.flatMap((file) =>
      checkWorkflow(readFileSync(file, 'utf8'), {
        nodeRange,
        pnpmVersion,
        unreleasedActionPrefixes: args.unreleasedActionPrefix,
      }).map((error) => `${file}: ${error}`),
    );

    if (pkg.engines?.pnpm && !satisfies(pnpmVersion, pkg.engines.pnpm)) {
      failures.push(
        `Set engines.pnpm to a range accepting ${pnpmVersion}, matching packageManager.`,
      );
    }

    if (!failures.length) {
      return;
    }

    console.error(failures.join('\n'));
    process.exitCode = 1;
  },
});
