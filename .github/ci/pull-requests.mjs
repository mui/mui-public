// Reads a repository's open pull requests with what a workflow that fixes them decides on: the
// state of their checks and how many fix attempts the workflow has left.
import { CHECK_ROLLUP_FRAGMENT, summarizeChecks } from './checks.mjs';

// The ai-pause workflow labels pull requests a person took over; removing the label hands them
// back.
const PAUSED_LABEL = 'ai: paused';

const QUERY = `query ($owner: String!, $repo: String!, $search: String!, $attemptStatus: String!) {
  repository(owner: $owner, name: $repo) { defaultBranchRef { name } }
  search(query: $search, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        id
        number
        url
        isDraft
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
          committedDate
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
 * @typedef {object} PullRequest
 * @property {string} id The node ID.
 * @property {number} number
 * @property {string} url
 * @property {boolean} isDraft
 * @property {string} baseRefName
 * @property {string} branch
 * @property {string} sha The head commit.
 * @property {'passing' | 'pending' | 'failing'} checks `passing` once every check, the required
 *   ones included, reported and passed; Argos's screenshot review doesn't count.
 * @property {string[]} pending The checks still running, and the required ones not reported yet.
 * @property {import('./checks.mjs').FailedCheck[]} failed
 * @property {string[]} missing The required checks that never reported within the timeout: their
 *   CI didn't run, and they fail the pull request.
 * @property {'available' | 'tried' | 'exhausted'} attempts Whether the workflow may attempt a fix:
 *   `tried` when it already attempted the head commit, `exhausted` when out of attempts.
 */

/**
 * The oldest first, up to 50, leaving out paused ones.
 * @param {object} options
 * @param {import('@octokit/rest').Octokit} options.github github-script's client.
 * @param {string} options.owner
 * @param {string} options.repo
 * @param {string} options.search Search qualifiers that pick the pull requests, such as
 *   `author:app/code-infra-auditor`.
 * @param {string} options.attemptStatus The commit status context the workflow records each fix
 *   attempt with.
 * @param {number} options.maxAttempts Per pull request, counted across force-pushes, such as
 *   Renovate's rebases, and since the paused label was last removed.
 * @param {number} options.timeoutMs How long after the head commit a required check may stay
 *   unreported.
 * @returns {Promise<{ defaultBranch: string, pullRequests: PullRequest[] }>}
 */
export async function listPullRequests({
  github,
  owner,
  repo,
  search,
  attemptStatus,
  maxAttempts,
  timeoutMs,
}) {
  /** @type {{ repository: { defaultBranchRef: { name: string } }, search: { nodes: any[] } }} */
  const data = await github.graphql(QUERY, {
    owner,
    repo,
    search: `repo:${owner}/${repo} is:pr is:open ${search} -label:"${PAUSED_LABEL}" sort:created-asc`,
    attemptStatus,
  });

  // The checks each base branch's rulesets require.
  const bases = [...new Set(data.search.nodes.map((pullRequest) => pullRequest.baseRefName))];
  const requiredByBase = new Map(
    await Promise.all(
      bases.map(async (branch) => {
        const rules = await github.paginate('GET /repos/{owner}/{repo}/rules/branches/{branch}', {
          owner,
          repo,
          branch,
        });
        const required = rules
          .filter((rule) => rule.type === 'required_status_checks')
          .flatMap((rule) => rule.parameters.required_status_checks.map((check) => check.context));
        return /** @type {const} */ ([branch, required]);
      }),
    ),
  );

  const now = Date.now();
  return {
    defaultBranch: data.repository.defaultBranchRef.name,
    pullRequests: data.search.nodes.map((pullRequest) => {
      const commit = pullRequest.commits.nodes[0].commit;
      const summary = summarizeChecks(commit.statusCheckRollup);
      // The workflow's own record of attempts is no check of the pull request's.
      const reported = summary.reported.filter((name) => name !== attemptStatus);
      // A required check that hasn't reported, such as CircleCI's before its pipeline starts, is
      // pending until the timeout.
      const unreported = (requiredByBase.get(pullRequest.baseRefName) ?? []).filter(
        (name) => !reported.includes(name),
      );
      const overdue = now - Date.parse(commit.committedDate) > timeoutMs;
      const missing = overdue ? unreported : [];
      const pending = [...summary.pending, ...(overdue ? [] : unreported)];
      /** @type {PullRequest['checks']} */
      let checks = 'pending';
      if (summary.failed.length > 0 || missing.length > 0) {
        checks = 'failing';
      } else if (reported.length > 0 && pending.length === 0) {
        checks = 'passing';
      }

      const resumedAt = pullRequest.resumes.nodes
        .filter((event) => event.label?.name === PAUSED_LABEL)
        .map((event) => event.createdAt)
        .sort()
        .at(-1);
      const attempted = new Set(
        [
          ...pullRequest.history.nodes.map((node) => node.commit),
          ...pullRequest.rebases.nodes.map((node) => node.beforeCommit).filter(Boolean),
        ]
          .filter(
            (node) =>
              node.status?.context && (!resumedAt || node.status.context.createdAt > resumedAt),
          )
          .map((node) => node.oid),
      );
      /** @type {PullRequest['attempts']} */
      let attempts = 'available';
      // Out of attempts wins over attempted at this commit: the last attempt may leave the head
      // unchanged.
      if (attempted.size >= maxAttempts) {
        attempts = 'exhausted';
      } else if (attempted.has(pullRequest.headRefOid)) {
        attempts = 'tried';
      }

      return {
        id: pullRequest.id,
        number: pullRequest.number,
        url: pullRequest.url,
        isDraft: pullRequest.isDraft,
        baseRefName: pullRequest.baseRefName,
        branch: pullRequest.headRefName,
        sha: pullRequest.headRefOid,
        checks,
        pending,
        failed: summary.failed,
        missing,
        attempts,
      };
    }),
  };
}
