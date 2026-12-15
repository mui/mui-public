// The Renovate fixer's scan: picks one of Renovate's failing pull requests for the agent.
import { listPullRequests } from '../ci/pull-requests.mjs';

/**
 * Returns the oldest of Renovate's pull requests the agent should fix, if any.
 * @param {object} options
 * @param {import('@octokit/rest').Octokit} options.github github-script's client.
 * @param {string} options.owner
 * @param {string} options.repo
 * @param {number} options.maxAttempts
 * @param {number} options.timeoutMs
 * @param {(message: string) => void} options.log
 */
export async function scan({ github, owner, repo, maxAttempts, timeoutMs, log }) {
  const [{ defaultBranch, pullRequests }, fixes] = await Promise.all([
    listPullRequests({
      github,
      owner,
      repo,
      // Leaving out updates a person put on hold.
      search: 'author:app/code-infra-renovate -label:"on hold"',
      // The workflow's record_attempt job writes it.
      attemptStatus: 'renovate-fix',
      maxAttempts,
      timeoutMs,
    }),
    // The App's open pull requests, whose descriptions link the Renovate pull request they fix.
    /** @type {Promise<{ search: { nodes: Array<{ body: string }> } }>} */ (
      github.graphql(
        `query ($search: String!) {
          search(query: $search, type: ISSUE, first: 100) { nodes { ... on PullRequest { body } } }
        }`,
        { search: `repo:${owner}/${repo} is:pr is:open author:app/code-infra-auditor` },
      )
    ),
  ]);
  // By its full link: a bare `#123` in a fix's description can come from quoted release notes.
  const hasFix = (pullRequest) =>
    fixes.search.nodes.some(({ body }) =>
      (body ?? '')
        .split(pullRequest.url)
        .slice(1)
        .some((after) => !/^\d/.test(after)),
    );
  for (const pullRequest of pullRequests) {
    log(`#${pullRequest.number}: checks ${pullRequest.checks}, attempts ${pullRequest.attempts}`);
  }
  // The oldest, once every check finished.
  const fixable = pullRequests.find(
    (pullRequest) =>
      pullRequest.baseRefName === defaultBranch &&
      pullRequest.checks === 'failing' &&
      pullRequest.pending.length === 0 &&
      pullRequest.attempts === 'available' &&
      !hasFix(pullRequest),
  );
  return fixable
    ? {
        number: fixable.number,
        branch: fixable.branch,
        sha: fixable.sha,
        failed: fixable.failed,
        missing: fixable.missing,
      }
    : null;
}
