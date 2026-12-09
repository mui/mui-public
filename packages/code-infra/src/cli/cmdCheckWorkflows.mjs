import { readFile } from 'node:fs/promises';
import { execa } from 'execa';
import { mapAsync } from 'es-toolkit/array';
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
  async handler(args) {
    const pkg = JSON.parse(await readFile('package.json', 'utf8'));
    const pnpmVersion = /^pnpm@([^+]+)/.exec(pkg.packageManager ?? '')?.[1];
    const nodeRange = pkg.engines?.node;

    if (!pnpmVersion || !valid(pnpmVersion)) {
      throw new Error('Set packageManager to pnpm@<full version> before checking workflows.');
    }

    if (typeof nodeRange !== 'string' || !validRange(nodeRange)) {
      throw new Error('Declare engines.node as a supported Node.js semver range.');
    }

    let paths = args.files;

    if (!paths.length) {
      const { stdout } = await execa('git', [
        'ls-files',
        '-z',
        '.github/**/*.yml',
        '.github/**/*.yaml',
        '.circleci/config.yml',
      ]);

      paths = stdout.split('\0').filter(Boolean);
    }

    const perFileFailures = await mapAsync(paths, async (file) => {
      const source = await readFile(file, 'utf8');

      return checkWorkflow(source, {
        nodeRange,
        pnpmVersion,
        unreleasedActionPrefixes: args.unreleasedActionPrefix,
      }).map((error) => `${file}: ${error}`);
    });

    const failures = perFileFailures.flat();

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
