// Decides what the auditor shepherd does with one of the auditors' open pull requests, from the
// pull request as its scan step's GraphQL query returns it. Pure, so the decision is tested without
// GitHub; the workflow does the fetching and the mutations.

// A check's conclusion or state; any other, such as a check run without a conclusion yet, is
// pending. A skipped check passes.
const buckets = {
  SUCCESS: 'pass',
  SKIPPED: 'pass',
  NEUTRAL: 'pass',
  CANCELLED: 'cancel',
  FAILURE: 'fail',
  ERROR: 'fail',
  TIMED_OUT: 'fail',
  ACTION_REQUIRED: 'fail',
  STARTUP_FAILURE: 'fail',
};
const bucketOf = (state) => buckets[state] ?? 'pending';

// Check runs and commit statuses alike, the latest of each name per workflow: two workflows can run
// jobs of the same name, such as a real one and a no-op stand-in, and either failing fails the
// check. A run that hasn't started yet is the latest.
function checksOf(commit) {
  const latest = new Map();
  for (const context of commit.statusCheckRollup?.contexts.nodes ?? []) {
    // The shepherd's own record of a fix attempt.
    if (context.context === 'auditor-shepherd') {
      continue;
    }
    const run = context.checkSuite?.workflowRun;
    // A commit status has a context; a check run has a name instead.
    const check =
      context.context === undefined
        ? {
            name: context.name,
            bucket: bucketOf(context.conclusion),
            at: context.startedAt ?? '9999',
            workflow: run?.workflow.name,
            run: run?.databaseId,
          }
        : {
            name: context.context,
            bucket: bucketOf(context.state),
            at: context.createdAt,
          };
    const key = JSON.stringify([check.workflow, check.name]);
    if (!latest.has(key) || check.at > latest.get(key).at) {
      latest.set(key, check);
    }
  }
  return [...latest.values()];
}

// A person who pushed to the pull request took it over: the shepherd would treat their work in
// progress as the pull request's own. The auditors and the agent commit as the App, a `[bot]`
// account; the agent's co-author trailer names a person's account, so only the main author counts.
// Merge commits, such as from GitHub's "Update branch", don't count.
function takenOver(pullRequest) {
  return pullRequest.history.nodes.some(({ commit }) => {
    const login = commit.authors.nodes[0]?.user?.login;
    return commit.parents.totalCount === 1 && login && !login.endsWith('[bot]');
  });
}

function statusOf(pullRequest, { required, maxAttempts, timeoutMs, now }) {
  if (takenOver(pullRequest)) {
    return { status: 'taken over' };
  }
  const commit = pullRequest.commits.nodes[0].commit;
  const checks = checksOf(commit);
  const reported = new Set(checks.map((check) => check.name));
  const missing = [...required].filter((name) => !reported.has(name));
  if (
    checks.length > 0 &&
    missing.length === 0 &&
    checks.every((check) => check.bucket === 'pass')
  ) {
    return { status: 'passing' };
  }
  // A cancelled check blocks the pull request like a failing one, unless a job of its workflow run
  // failed: a failing matrix job cancels its siblings. A required check that still hasn't reported
  // once the timeout has passed blocks it too: its CI never ran.
  const failedRuns = new Set(
    checks.filter((check) => check.bucket === 'fail' && check.run).map((check) => check.run),
  );
  const failed = checks
    .filter(
      (check) =>
        check.bucket === 'fail' || (check.bucket === 'cancel' && !failedRuns.has(check.run)),
    )
    .map((check) => check.name);
  const overdue = now - Date.parse(commit.committedDate) > timeoutMs ? missing : [];
  if (failed.length === 0 && overdue.length === 0) {
    return { status: 'pending' };
  }
  // The commits the record job marked with an `auditor-shepherd` status, one per fix attempt. Out
  // of attempts wins over attempted at this commit: the last attempt may leave the head unchanged.
  const attempted = new Set(
    pullRequest.history.nodes
      .filter(({ commit: { status } }) => status?.context)
      .map(({ commit: { oid } }) => oid),
  );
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
 *   ready: boolean, failed?: string[], missing?: string[] }} What to do: hand a `fixable` one to the
 *   agent with its failed and overdue checks, and mark a `ready` one ready for review.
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
