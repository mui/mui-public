// The auditor shepherd's scan: marks the auditors' passing drafts ready for review, and picks one
// failing pull request for the agent.
import { CHECK_ROLLUP_FIELDS, summarizeChecks } from '../ci/checks.mjs';
import { attemptedCommits, historyFields, takenOver } from '../ci/pull-request.mjs';

// The commit status the record job marks each fix attempt with.
const ATTEMPT_STATUS = 'auditor-shepherd';

const QUERY = `query ($search: String!) {
  search(query: $search, type: ISSUE, first: 50) {
    nodes {
      ... on PullRequest {
        id
        number
        isDraft
        createdAt
        baseRefName
        headRefName
        headRefOid
        draftChanges: timelineItems(itemTypes: [READY_FOR_REVIEW_EVENT, CONVERT_TO_DRAFT_EVENT]) {
          filteredCount
        }
        ${historyFields(ATTEMPT_STATUS)}
        commits(last: 1) { nodes { commit {
          committedDate
          statusCheckRollup { ${CHECK_ROLLUP_FIELDS} }
        } } }
      }
    }
  }
}`;

function statusOf(pullRequest, { required, maxAttempts, timeoutMs, now }) {
  if (takenOver(pullRequest)) {
    return { status: 'taken over' };
  }
  const commit = pullRequest.commits.nodes[0].commit;
  const { reported, pending, failed } = summarizeChecks(commit.statusCheckRollup, {
    exclude: [ATTEMPT_STATUS],
  });
  const missing = [...required].filter((name) => !reported.includes(name));
  // Checks only a person can resolve, such as Argos's, don't hold the draft back: its review does.
  if (reported.length > 0 && missing.length === 0 && failed.length === 0 && pending.length === 0) {
    return { status: 'passing' };
  }
  // A required check that still hasn't reported once the timeout has passed blocks the pull request
  // too: its CI never ran.
  const overdue = now - Date.parse(commit.committedDate) > timeoutMs ? missing : [];
  if (failed.length === 0 && overdue.length === 0) {
    return { status: 'pending' };
  }
  // Out of attempts wins over attempted at this commit: the last attempt may leave the head
  // unchanged.
  const attempted = attemptedCommits(pullRequest);
  if (attempted.size >= maxAttempts) {
    return { status: 'exhausted' };
  }
  if (attempted.has(pullRequest.headRefOid)) {
    return { status: 'tried' };
  }
  return { status: 'fixable', failed, missing: overdue };
}

/**
 * @param {any} pullRequest One of the scan query's search results.
 * @param {{ required: Iterable<string>, maxAttempts: number, timeoutMs: number, now: number }} options
 *   The check names the base branch requires, the fix attempts allowed, how long a required check
 *   may stay unreported, and the current time in milliseconds.
 * @returns {{ status: 'taken over' | 'passing' | 'pending' | 'exhausted' | 'tried' | 'fixable',
 *   ready: boolean, failed?: import('../ci/checks.mjs').FailedCheck[], missing?: string[] }} What
 *   to do: hand a `fixable` one to the agent with its failed and overdue checks, and mark a `ready`
 *   one ready for review.
 */
export function decide(pullRequest, options) {
  const decision = statusOf(pullRequest, options);
  // A draft goes to review once its checks pass, or once the shepherd is out of attempts so it
  // doesn't sit unnoticed, but only once: never after a person turned it back into a draft.
  const ready =
    (decision.status === 'passing' || decision.status === 'exhausted') &&
    pullRequest.isDraft &&
    pullRequest.draftChanges.filteredCount === 0;
  return { ...decision, ready };
}

const messages = {
  passing: 'checks pass',
  'taken over': 'a person pushed to it',
  tried: 'checks fail, already attempted at this commit',
  exhausted: 'checks fail, out of fix attempts',
  fixable: 'checks fail',
  pending: 'checks pending',
};

/**
 * Marks the auditors' drafts that are ready for review, and returns the oldest pull request the
 * agent should fix, if any.
 * @param {object} options
 * @param {import('@octokit/rest').Octokit} options.github github-script's client, with a token that
 *   may mark pull requests ready.
 * @param {string} options.owner
 * @param {string} options.repo
 * @param {number} options.maxAttempts
 * @param {number} options.timeoutMs
 * @param {(message: string) => void} options.log
 */
export async function scan({ github, owner, repo, maxAttempts, timeoutMs, log }) {
  /** @type {{ search: { nodes: any[] } }} */
  const { search } = await github.graphql(QUERY, {
    search: `repo:${owner}/${repo} is:pr is:open author:app/code-infra-auditor`,
  });
  const pullRequests = search.nodes.sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt),
  );

  // The checks each base branch's rulesets require. One not reported yet, such as CircleCI's before
  // its pipeline starts, is missing from the pull request's checks.
  const bases = [...new Set(pullRequests.map((pullRequest) => pullRequest.baseRefName))];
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
  const decisions = pullRequests.map((pullRequest) => {
    const decision = decide(pullRequest, {
      required: requiredByBase.get(pullRequest.baseRefName) ?? [],
      maxAttempts,
      timeoutMs,
      now,
    });
    log(
      `#${pullRequest.number}: ${messages[decision.status]}${decision.ready ? ', marking it ready' : ''}`,
    );
    return { pullRequest, ...decision };
  });

  await Promise.all(
    decisions
      .filter((decision) => decision.ready)
      .map(async ({ pullRequest }) => {
        try {
          await github.graphql(
            `mutation ($id: ID!) {
              markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId }
            }`,
            { id: pullRequest.id },
          );
        } catch (error) {
          log(`Couldn't mark #${pullRequest.number} ready: ${error.message}`);
        }
      }),
  );

  const picked = decisions.find((decision) => decision.status === 'fixable');
  if (!picked) {
    return null;
  }
  log(`#${picked.pullRequest.number}: handing it to the agent`);
  return {
    number: picked.pullRequest.number,
    branch: picked.pullRequest.headRefName,
    sha: picked.pullRequest.headRefOid,
    failed: picked.failed,
    missing: picked.missing,
  };
}
