// The Renovate fixer's scan: picks one of Renovate's failing pull requests for the agent.
import { CHECK_ROLLUP_FRAGMENT, summarizeChecks } from '../ci/checks.mjs';

// The commit status the workflow's record_attempt job marks each fix attempt with.
const ATTEMPT_STATUS = 'renovate-fix';

// Pull requests a person took over carry this label; removing it hands them back.
const PAUSED_LABEL = 'ai: paused';

// Renovate's open pull requests, the repository's default branch, and the App's open pull
// requests, whose descriptions link the Renovate pull request they fix. Each Renovate pull
// request's recent heads, those its rebases replaced included, carry the attempt statuses.
const QUERY = `query (
  $owner: String!
  $repo: String!
  $renovate: String!
  $fixes: String!
  $attemptStatus: String!
) {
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
        resumes: timelineItems(itemTypes: [UNLABELED_EVENT], last: 10) { nodes {
          ... on UnlabeledEvent { createdAt label { name } }
        } }
        history: commits(last: 20) { nodes { commit { ...Attempt } } }
        rebases: timelineItems(itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT], last: 50) { nodes {
          ... on HeadRefForcePushedEvent { beforeCommit { ...Attempt } }
        } }
        commits(last: 1) { nodes { commit {
          statusCheckRollup { ...CheckRollup }
        } } }
      }
    }
  }
}
fragment Attempt on Commit {
  oid
  status { context(name: $attemptStatus) { createdAt } }
}
${CHECK_ROLLUP_FRAGMENT}`;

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
  // By its full link: a bare `#123` in a fix's description can come from quoted release notes.
  const linksIt = (body) =>
    body
      .split(pullRequest.url)
      .slice(1)
      .some((after) => !/^\d/.test(after));
  if (fixBodies.some(linksIt)) {
    return { status: 'a fix pull request is open' };
  }
  // Attempts since a person last removed the paused label, across Renovate's rebases.
  const resumedAt = pullRequest.resumes.nodes
    .filter((event) => event.label?.name === PAUSED_LABEL)
    .map((event) => event.createdAt)
    .sort()
    .at(-1);
  const attempted = [
    ...pullRequest.history.nodes.map((node) => node.commit),
    ...pullRequest.rebases.nodes.map((node) => node.beforeCommit).filter(Boolean),
  ]
    .filter(
      (node) => node.status?.context && (!resumedAt || node.status.context.createdAt > resumedAt),
    )
    .map((node) => node.oid);
  // Out of attempts wins over attempted at this commit: the last attempt may leave the head
  // unchanged.
  if (new Set(attempted).size >= maxAttempts) {
    return { status: 'out of fix attempts' };
  }
  if (attempted.includes(pullRequest.headRefOid)) {
    return { status: 'already attempted at this commit' };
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
    // Leaving out updates a person put on hold or took over.
    renovate: `repo:${owner}/${repo} is:pr is:open author:app/code-infra-renovate -label:"on hold" -label:"${PAUSED_LABEL}" sort:created-asc`,
    fixes: `repo:${owner}/${repo} is:pr is:open author:app/code-infra-auditor`,
    attemptStatus: ATTEMPT_STATUS,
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
