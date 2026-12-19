const RELEASE_LABEL = 'release';
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

/**
 * @typedef {Awaited<ReturnType<import('@octokit/rest').Octokit['pulls']['list']>>['data'][number]} Pull
 */

/**
 * @param {Pull} pull
 */
function isRelease(pull) {
  return Boolean(pull.merged_at) && pull.labels.some((label) => label.name === RELEASE_LABEL);
}

/**
 * @param {Pull} pull
 */
function mergedAt(pull) {
  return Date.parse(pull.merged_at ?? '');
}

/**
 * The most recently merged pull request labeled `release`.
 *
 * @param {import('@octokit/rest').Octokit} octokit
 * @param {{ owner: string, repo: string }} repository
 * @returns {Promise<Pull | null>}
 */
export async function findReleasePull(octokit, repository) {
  // Not the search API: its index lags merges by minutes, so it misses a release just merged.
  const pages = octokit.paginate.iterator(octokit.pulls.list, {
    ...repository,
    state: 'closed',
    sort: 'updated',
    direction: 'desc',
    per_page: PAGE_SIZE,
  });

  /** @type {Pull | null} */
  let latest = null;
  let count = 0;

  for await (const { data } of pages) {
    for (const pull of data) {
      if (!isRelease(pull)) {
        continue;
      }

      if (!latest || mergedAt(pull) > mergedAt(latest)) {
        latest = pull;
      }
    }

    count += 1;
    const oldest = data.at(-1);

    // A pull is updated when it merges, so later pages hold none merged after `latest`.
    if (!oldest || count === MAX_PAGES) {
      break;
    }

    if (latest && Date.parse(oldest.updated_at) < mergedAt(latest)) {
      break;
    }
  }

  return latest;
}
