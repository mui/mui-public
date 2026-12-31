const RELEASE_LABEL = 'release';
const PAGE_SIZE = 50;
const MAX_PAGES = 5;

/**
 * @typedef {Awaited<ReturnType<import('@octokit/rest').Octokit['issues']['listForRepo']>>['data'][number]} Issue
 */

/**
 * @param {Issue} issue
 */
function mergedAt(issue) {
  return Date.parse(issue.pull_request?.merged_at ?? '');
}

/**
 * The most recently merged pull request labeled `release`.
 *
 * @param {import('@octokit/rest').Octokit} octokit
 * @param {{ owner: string, repo: string }} repository
 */
export async function findReleasePull(octokit, repository) {
  // Not the search API: its index lags merges by minutes, so it misses a release just merged.
  const pages = octokit.paginate.iterator(octokit.issues.listForRepo, {
    ...repository,
    state: 'closed',
    labels: RELEASE_LABEL,
    sort: 'updated',
    direction: 'desc',
    per_page: PAGE_SIZE,
  });

  /** @type {Issue | null} */
  let latest = null;
  let count = 0;

  for await (const { data } of pages) {
    for (const issue of data) {
      if (!issue.pull_request?.merged_at) {
        continue;
      }

      if (!latest || mergedAt(issue) > mergedAt(latest)) {
        latest = issue;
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

  if (!latest) {
    return null;
  }

  const { data } = await octokit.pulls.get({ ...repository, pull_number: latest.number });

  // REST API version 2026-03-10 leaves `merge_commit_sha` out of pull requests. The event of the
  // merge still has it.
  const events = await octokit.paginate(octokit.issues.listEvents, {
    ...repository,
    issue_number: latest.number,
    per_page: 100,
  });
  const merged = events.find(({ event }) => event === 'merged');

  return { ...data, merge_commit_sha: merged?.commit_id ?? null };
}
