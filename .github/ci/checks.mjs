// Reads a commit's checks, as the GraphQL `statusCheckRollup` lists them, the same way in every
// workflow that acts on CI results.

/**
 * The `statusCheckRollup` selection `summarizeChecks` reads. Interpolate it into a query's commit:
 * `statusCheckRollup { ${CHECK_ROLLUP_FIELDS} }`. A commit has about 20 checks; only the first
 * 100 are read.
 */
export const CHECK_ROLLUP_FIELDS = `contexts(first: 100) { nodes {
  ... on CheckRun {
    name
    conclusion
    startedAt
    checkSuite { workflowRun { databaseId workflow { name } } }
  }
  ... on StatusContext { context state createdAt }
} }`;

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

/**
 * @param {{ contexts: { nodes: any[] } } | null | undefined} rollup A commit's `statusCheckRollup`,
 *   selected with `CHECK_ROLLUP_FIELDS`.
 * @param {{ exclude?: string[] }} [options] Commit status contexts to leave out, such as a
 *   workflow's own record of its attempts.
 * @returns {{ reported: string[], failed: string[], pending: string[] }} The names of the checks
 *   that reported, of those that block the commit, and of those still running. Every reported check
 *   passed when none failed or is pending.
 */
export function summarizeChecks(rollup, { exclude = [] } = {}) {
  // Check runs and commit statuses alike, the latest of each name per workflow: two workflows can
  // run jobs of the same name, such as a real one and a no-op stand-in, and either failing fails
  // the check. A run that hasn't started yet is the latest.
  const latest = new Map();
  for (const context of rollup?.contexts.nodes ?? []) {
    if (exclude.includes(context.context)) {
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
        : { name: context.context, bucket: bucketOf(context.state), at: context.createdAt };
    const key = JSON.stringify([check.workflow, check.name]);
    if (!latest.has(key) || check.at > latest.get(key).at) {
      latest.set(key, check);
    }
  }
  const checks = [...latest.values()];
  // A cancelled check blocks the commit like a failing one, unless a job of its workflow run
  // failed: a failing matrix job cancels its siblings.
  const failedRuns = new Set(
    checks.filter((check) => check.bucket === 'fail' && check.run).map((check) => check.run),
  );
  const namesOf = (predicate) => [...new Set(checks.filter(predicate).map((check) => check.name))];
  return {
    reported: namesOf(() => true),
    failed: namesOf(
      (check) =>
        check.bucket === 'fail' || (check.bucket === 'cancel' && !failedRuns.has(check.run)),
    ),
    pending: namesOf((check) => check.bucket === 'pending'),
  };
}
