// The auditor shepherd's scan: reads the auditors' open pull requests and says which to mark ready,
// which to pause, and which one the agent should fix. It only reads; the workflow acts on the
// result.
import { CHECK_ROLLUP_FRAGMENT, summarizeChecks } from '../ci/checks.mjs';

// The commit status the workflow's record_attempt job marks each fix attempt with.
const ATTEMPT_STATUS = 'auditor-shepherd';

// Pull requests a person took over, or the shepherd gave up on, carry this label; removing it hands
// them back.
const PAUSED_LABEL = 'ai: paused';

const QUERY = `query ($search: String!, $attemptStatus: String!) {
  search(query: $search, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        id
        number
        isDraft
        baseRefName
        headRefName
        headRefOid
        resumes: timelineItems(itemTypes: [UNLABELED_EVENT], last: 10) { nodes {
          ... on UnlabeledEvent { createdAt label { name } }
        } }
        history: commits(last: 20) { nodes { commit {
          oid
          status { context(name: $attemptStatus) { createdAt } }
        } } }
        commits(last: 1) { nodes { commit {
          committedDate
          statusCheckRollup { ...CheckRollup }
        } } }
      }
    }
  }
}
${CHECK_ROLLUP_FRAGMENT}`;

/**
 * @param {any} pullRequest One of the scan query's search results.
 * @param {{ required: Iterable<string>, maxAttempts: number, timeoutMs: number, now: number }} options
 *   The check names the base branch requires, the fix attempts allowed, how long a required check
 *   may stay unreported, and the current time in milliseconds.
 * @returns {{ checks: 'passing' | 'pending' | 'failing',
 *   failed: import('../ci/checks.mjs').FailedCheck[], missing: string[],
 *   attempts: 'available' | 'tried' | 'exhausted' }} Its checks, with the failed ones and the
 *   required ones that never reported, and whether the agent may attempt a fix.
 */
export function decide(pullRequest, { required, maxAttempts, timeoutMs, now }) {
  const commit = pullRequest.commits.nodes[0].commit;
  const summary = summarizeChecks(commit.statusCheckRollup);
  // Its own record of attempts is no check of the pull request's.
  const reported = summary.reported.filter((name) => name !== ATTEMPT_STATUS);
  const { failed, pending } = summary;
  // A required check that hasn't reported, such as CircleCI's before its pipeline starts, is
  // pending; once the timeout has passed, its CI never ran and it blocks the pull request.
  const missing = [...required].filter((name) => !reported.includes(name));
  const overdue = now - Date.parse(commit.committedDate) > timeoutMs ? missing : [];
  /** @type {'passing' | 'pending' | 'failing'} */
  let checks = 'pending';
  if (failed.length > 0 || overdue.length > 0) {
    checks = 'failing';
  } else if (reported.length > 0 && missing.length === 0 && pending.length === 0) {
    checks = 'passing';
  }

  // Attempts since a person last removed the paused label, which gives the shepherd new ones.
  const resumedAt = pullRequest.resumes.nodes
    .filter((event) => event.label?.name === PAUSED_LABEL)
    .map((event) => event.createdAt)
    .sort()
    .at(-1);
  const attempted = pullRequest.history.nodes
    .map((node) => node.commit)
    .filter(
      (node) => node.status?.context && (!resumedAt || node.status.context.createdAt > resumedAt),
    )
    .map((node) => node.oid);
  /** @type {'available' | 'tried' | 'exhausted'} */
  let attempts = 'available';
  // Out of attempts wins over attempted at this commit: the last attempt may leave the head
  // unchanged.
  if (attempted.length >= maxAttempts) {
    attempts = 'exhausted';
  } else if (attempted.includes(pullRequest.headRefOid)) {
    attempts = 'tried';
  }
  return { checks, failed, missing: overdue, attempts };
}

/**
 * Reads the auditors' open pull requests, except paused ones.
 * @param {object} options
 * @param {import('@octokit/rest').Octokit} options.github github-script's client.
 * @param {string} options.owner
 * @param {string} options.repo
 * @param {number} options.maxAttempts
 * @param {number} options.timeoutMs
 * @param {(message: string) => void} options.log
 */
export async function scan({ github, owner, repo, maxAttempts, timeoutMs, log }) {
  /** @type {{ search: { nodes: any[] } }} */
  const { search } = await github.graphql(QUERY, {
    search: `repo:${owner}/${repo} is:pr is:open author:app/code-infra-auditor -label:"${PAUSED_LABEL}" sort:created-asc`,
    attemptStatus: ATTEMPT_STATUS,
  });

  // The checks each base branch's rulesets require.
  const bases = [...new Set(search.nodes.map((pullRequest) => pullRequest.baseRefName))];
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
        return /** @type {const} */ ([branch, new Set(required)]);
      }),
    ),
  );

  const now = Date.now();
  /**
   * The node IDs of the drafts to mark ready, the numbers of the pull requests to label paused, and
   * the oldest one the agent should fix.
   * @type {{ ready: string[], pause: number[], failing: null | { number: number, branch: string,
   *   sha: string, failed: import('../ci/checks.mjs').FailedCheck[], missing: string[] } }}
   */
  const result = { ready: [], pause: [], failing: null };
  for (const pullRequest of search.nodes) {
    const { checks, failed, missing, attempts } = decide(pullRequest, {
      required: requiredByBase.get(pullRequest.baseRefName) ?? [],
      maxAttempts,
      timeoutMs,
      now,
    });
    log(`#${pullRequest.number}: checks ${checks}, attempts ${attempts}`);
    // Once out of attempts, a person takes over: the draft goes to review so it doesn't sit
    // unnoticed, and the label keeps the shepherd away until they remove it.
    const givenUp = checks === 'failing' && attempts === 'exhausted';
    if (pullRequest.isDraft && (checks === 'passing' || givenUp)) {
      result.ready.push(pullRequest.id);
    }
    if (givenUp) {
      result.pause.push(pullRequest.number);
    }
    // Oldest first, as the search sorts them.
    if (checks === 'failing' && attempts === 'available' && !result.failing) {
      result.failing = {
        number: pullRequest.number,
        branch: pullRequest.headRefName,
        sha: pullRequest.headRefOid,
        failed,
        missing,
      };
    }
  }
  return result;
}
