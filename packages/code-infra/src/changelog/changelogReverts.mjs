import { PULL_REFERENCE } from './changelogChanges.mjs';

/**
 * @typedef {import('./types.ts').ChangelogChange} ChangelogChange
 */

/**
 * @typedef {Object} RevertCandidate
 * @property {number} number - Of the pull request
 * @property {string} url - Of the pull request
 * @property {string | null} body - Of the pull request
 */

// At the start of the body, as GitHub writes it: a mere mention of another pull request isn't one.
const REVERT = new RegExp(`^\\s*Reverts:?\\s+${PULL_REFERENCE.source}`, 'i');

/**
 * @param {RevertCandidate} pull
 * @returns {number | null}
 */
function getRevertedNumber({ url, body }) {
  const groups = REVERT.exec(body ?? '')?.groups;

  if (!groups) {
    return null;
  }

  const owner = groups.urlOwner ?? groups.owner;
  const repository = `https://github.com/${owner}/${groups.urlRepo ?? groups.repo}/`;

  if (owner && !url.toLowerCase().startsWith(repository.toLowerCase())) {
    return null;
  }

  return Number(groups.number);
}

/**
 * The pull requests that cancel out: each one reverted in the same release, and its revert. Newest
 * first, so that a revert that a later one undid doesn't hide the change it reverted.
 *
 * @param {readonly RevertCandidate[]} pulls - In the order of their commits, oldest first
 * @returns {Set<number>}
 */
export function findCanceled(pulls) {
  const numbers = new Set(pulls.map((pull) => pull.number));
  /** @type {Set<number>} */
  const canceled = new Set();

  for (const pull of [...pulls].reverse()) {
    const target = getRevertedNumber(pull);

    if (canceled.has(pull.number) || target === null || !numbers.has(target)) {
      continue;
    }

    canceled.add(target);
    canceled.add(pull.number);
  }

  return canceled;
}

/**
 * Splits off the changes that a revert in the same release undoes, and those reverts. A revert of a
 * change of an earlier release stays: it changes what users get.
 *
 * @param {ChangelogChange[]} all - All the changes of the release, oldest first
 * @returns {{ changes: ChangelogChange[], reverted: ChangelogChange[] }}
 */
export function splitReverted(all) {
  const canceled = findCanceled(
    all.flatMap(({ pullRequest, url }) =>
      pullRequest ? [{ number: pullRequest.number, url, body: pullRequest.body }] : [],
    ),
  );

  const isCanceled = (/** @type {ChangelogChange} */ { pullRequest }) =>
    pullRequest !== null && canceled.has(pullRequest.number);

  return {
    changes: all.filter((change) => !isCanceled(change)),
    reverted: all.filter(isCanceled),
  };
}
