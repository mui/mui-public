// The Renovate fixer's scan: picks one of Renovate's failing pull requests for the agent.
import { CHECK_ROLLUP_FIELDS, summarizeChecks } from '../ci/checks.mjs';
import { attemptStatus, historyFields, takenOver } from '../ci/pull-request.mjs';

// The commit status the record job marks each fix attempt with.
export const ATTEMPT_STATUS = 'renovate-fix';

// Renovate's open pull requests, the repository's default branch, and the App's open pull
// requests, whose descriptions link the Renovate pull request they fix.
const QUERY = `query ($owner: String!, $repo: String!, $renovate: String!, $fixes: String!) {
  repository(owner: $owner, name: $repo) { defaultBranchRef { name } }
  fixes: search(query: $fixes, type: ISSUE, first: 100) {
    nodes { ... on PullRequest { body } }
  }
  search(query: $renovate, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        number
        url
        baseRefName
        headRefName
        headRefOid
        labels(first: 20) { nodes { name } }
        ${historyFields(ATTEMPT_STATUS)}
        commits(last: 1) { nodes { commit {
          statusCheckRollup { ${CHECK_ROLLUP_FIELDS} }
        } } }
      }
    }
  }
}`;

/**
 * @param {any} pullRequest One of the scan query's search results.
 * @param {{ defaultBranch: string, maxAttempts: number, fixBodies: string[] }} options The
 *   repository's default branch, the fix attempts allowed per pull request, and the descriptions
 *   of the App's open pull requests.
 * @returns {{ status: string, failed?: import('../ci/checks.mjs').FailedCheck[] }} `fixable`,
 *   with the failed checks to hand to the agent, or why the pull request is skipped.
 */
export function decide(pullRequest, { defaultBranch, maxAttempts, fixBodies }) {
  if (pullRequest.baseRefName !== defaultBranch) {
    return { status: 'not on the default branch' };
  }
  // A person put the update on hold.
  if (pullRequest.labels.nodes.some((label) => label.name === 'on hold')) {
    return { status: 'on hold' };
  }
  // Argos's check, left out of `failed`, waits for a person to review screenshots.
  const { failed, pending } = summarizeChecks(
    pullRequest.commits.nodes[0].commit.statusCheckRollup,
  );
  if (failed.length === 0) {
    return { status: 'not failing' };
  }
  if (pending.length > 0) {
    return { status: 'checks still running' };
  }
  if (takenOver(pullRequest)) {
    return { status: 'a person pushed to it' };
  }
  // By its full link: a bare `#123` in a fix's description can come from quoted release notes.
  const linksIt = (body) =>
    body
      .split(pullRequest.url)
      .slice(1)
      .some((after) => !/^\d/.test(after));
  if (fixBodies.some(linksIt)) {
    return { status: 'a fix pull request is open' };
  }
  const attempts = attemptStatus(pullRequest, maxAttempts);
  if (attempts) {
    return {
      status: attempts === 'exhausted' ? 'out of fix attempts' : 'already attempted at this commit',
    };
  }
  return { status: 'fixable', failed };
}

/**
 * Returns the oldest of Renovate's pull requests the agent should fix, if any.
 * @param {object} options
 * @param {import('@octokit/rest').Octokit} options.github github-script's client.
 * @param {string} options.owner
 * @param {string} options.repo
 * @param {number} options.maxAttempts
 * @param {(message: string) => void} options.log
 */
export async function scan({ github, owner, repo, maxAttempts, log }) {
  /** @type {{ repository: { defaultBranchRef: { name: string } }, fixes: { nodes: Array<{ body: string }> }, search: { nodes: any[] } }} */
  const { repository, fixes, search } = await github.graphql(QUERY, {
    owner,
    repo,
    renovate: `repo:${owner}/${repo} is:pr is:open author:app/code-infra-renovate sort:created-asc`,
    fixes: `repo:${owner}/${repo} is:pr is:open author:app/code-infra-auditor`,
  });
  const options = {
    defaultBranch: repository.defaultBranchRef.name,
    maxAttempts,
    fixBodies: fixes.nodes.map((pullRequest) => pullRequest.body ?? ''),
  };
  // Oldest first.
  for (const pullRequest of search.nodes) {
    const { status, failed } = decide(pullRequest, options);
    log(`#${pullRequest.number}: ${status}`);
    if (status === 'fixable') {
      log(`#${pullRequest.number}: handing it to the agent`);
      return {
        number: pullRequest.number,
        branch: pullRequest.headRefName,
        sha: pullRequest.headRefOid,
        failed,
      };
    }
  }
  return null;
}
