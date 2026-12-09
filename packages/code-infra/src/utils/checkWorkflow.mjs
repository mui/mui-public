import { isMap, isScalar, parseDocument, visit } from 'yaml';
import { minVersion, satisfies, valid } from 'semver';

const COMMIT_SHA = /^[a-f\d]{40}$/i;
const VERSION_TAG = /^v?\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/;
const IMAGE_DIGEST = /@sha256:[a-f\d]{64}$/i;

/**
 * @param {string} source
 * @param {{ nodeRange: string, pnpmVersion: string, unreleasedActionPrefixes?: string[] }} options
 * @returns {string[]}
 */
export function checkWorkflow(source, { nodeRange, pnpmVersion, unreleasedActionPrefixes = [] }) {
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

      if (
        !unreleasedActionPrefixes.some((prefix) => action.startsWith(prefix)) &&
        !VERSION_TAG.test(tag)
      ) {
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
