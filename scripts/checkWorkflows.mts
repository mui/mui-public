import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isMap, isScalar, parseDocument, visit } from 'yaml';
import { minVersion, satisfies, valid } from 'semver';

const COMMIT_SHA = /^[a-f\d]{40}$/i;
const VERSION_TAG = /^v?\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
const IMAGE_DIGEST = /@sha256:[a-f\d]{64}$/i;
const OWN_ACTION = 'mui/mui-public/.github/actions/';

export function checkWorkflow(source: string, nodeRange: string, pnpmVersion: string): string[] {
  const doc = parseDocument(source);
  const errors = doc.errors.map((error) => error.message);
  const minimum = minVersion(nodeRange);

  visit(doc, {
    Pair(_key, pair) {
      if (!isScalar(pair.key) || !isScalar(pair.value)) {
        return;
      }

      const key = pair.key.value;
      const value = String(pair.value.value);

      if (key === 'node-version' && valid(value) && !satisfies(value, nodeRange)) {
        errors.push(
          `Use Node.js ${minimum} or another version satisfying engines.node (${nodeRange}), instead of ${value}.`,
        );
      }

      if (key !== 'uses' || value.startsWith('./')) {
        return;
      }

      if (value.startsWith('docker://')) {
        if (!IMAGE_DIGEST.test(value)) {
          errors.push(`Pin ${value} with @sha256:<64-character digest>.`);
        }

        return;
      }

      const separator = value.lastIndexOf('@');
      const action = value.slice(0, separator);
      const ref = value.slice(separator + 1);

      if (separator === -1 || !COMMIT_SHA.test(ref)) {
        errors.push(
          `Replace ${value} with ${separator === -1 ? value : action}@<40-character commit SHA>.`,
        );
      }

      const tag = pair.value.comment?.trim().split(/\s/)[0] ?? '';

      if (!action.startsWith(OWN_ACTION) && !VERSION_TAG.test(tag)) {
        errors.push(`Annotate ${value} with its full release tag, for example # v1.2.3.`);
      }
    },
    Map(_key, map) {
      const action = map.get('uses');

      if (typeof action !== 'string' || !action.startsWith('pnpm/action-setup@')) {
        return;
      }

      const options = map.get('with');
      const version = isMap(options) ? options.get('version') : undefined;

      if (version !== undefined && String(version) !== pnpmVersion) {
        errors.push(
          `Use pnpm ${pnpmVersion} from packageManager, or omit the action's version input.`,
        );
      }
    },
  });

  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const pnpmVersion = pkg.packageManager.split('@')[1].split('+')[0];

  const files = process.argv.slice(2);

  const paths = files.length
    ? files
    : execFileSync(
        'git',
        ['ls-files', '.github/**/*.yml', '.github/**/*.yaml', '.circleci/config.yml'],
        { encoding: 'utf8' },
      )
        .trim()
        .split('\n');

  const failures = paths.flatMap((file) =>
    checkWorkflow(readFileSync(file, 'utf8'), pkg.engines.node, pnpmVersion).map(
      (error) => `${file}: ${error}`,
    ),
  );

  if (pkg.engines.pnpm !== pnpmVersion) {
    failures.push(`Set engines.pnpm to ${pnpmVersion}, matching packageManager.`);
  }

  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}
