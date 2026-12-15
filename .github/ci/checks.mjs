// Reads a commit's checks, as the GraphQL `statusCheckRollup` lists them, the same way in every
// workflow that acts on CI results.

/**
 * A CI job whose log can be fetched, whether found through a commit's checks or a provider's run
 * history.
 * @typedef {{ provider: 'github-actions', jobId: number }
 *   | { provider: 'circleci', workflowId: string, jobId: string }
 *   | { provider: 'netlify', deployId: string }} JobRef
 */

/**
 * A failing or cancelled check.
 * @typedef {object} FailedCheck
 * @property {string} name The check run's name or the status's context.
 * @property {'failed' | 'cancelled'} state
 * @property {'github-actions' | 'circleci' | 'netlify' | 'other'} provider
 * @property {string | null} url The check's details link.
 * @property {string} description The check run's title or the status's description.
 * @property {JobRef | null} job Where its log is, when it has one.
 * @property {string} output Another app's check run output, standing in for a log.
 */

/**
 * The `statusCheckRollup` selection `summarizeChecks` reads. A commit has about 20 checks; only the
 * first 100 are read.
 */
export const CHECK_ROLLUP_FIELDS = `contexts(first: 100) { nodes {
  ... on CheckRun {
    name
    conclusion
    startedAt
    databaseId
    detailsUrl
    title
    summary
    text
    checkSuite { app { slug } workflowRun { databaseId workflow { name } } }
  }
  ... on StatusContext { context state createdAt targetUrl description }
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

/** @returns {Pick<FailedCheck, 'provider' | 'url' | 'description' | 'job' | 'output'>} */
function identityOf(context) {
  if (context.context === undefined) {
    // A check run. A GitHub Actions check run's ID is its job's.
    const isActions = context.checkSuite?.app?.slug === 'github-actions';
    return {
      provider: isActions ? 'github-actions' : 'other',
      url: context.detailsUrl ?? null,
      description: context.title ?? '',
      job: isActions ? { provider: 'github-actions', jobId: context.databaseId } : null,
      output: isActions ? '' : [context.summary, context.text].filter(Boolean).join('\n\n'),
    };
  }
  const url = context.targetUrl ?? null;
  const circle = url?.match(/^https:\/\/app\.circleci\.com\/workflow\/([\w-]+)\/job\/([\w-]+)/);
  const netlify = url?.match(
    /^https:\/\/app\.netlify\.com\/(?:sites|projects)\/[^/]+\/deploys\/([a-f0-9]{24})/,
  );
  /** @type {JobRef | null} */
  let job = null;
  if (circle) {
    job = { provider: 'circleci', workflowId: circle[1], jobId: circle[2] };
  } else if (netlify) {
    job = { provider: 'netlify', deployId: netlify[1] };
  }
  return {
    provider: job?.provider ?? 'other',
    url,
    description: context.description ?? '',
    job,
    output: '',
  };
}

/**
 * @param {{ contexts: { nodes: any[] } } | null | undefined} rollup A commit's `statusCheckRollup`,
 *   selected with `CHECK_ROLLUP_FIELDS`.
 * @param {{ exclude?: string[] }} [options] Commit status contexts to leave out, such as a
 *   workflow's own record of its attempts.
 * @returns {{ reported: string[], pending: string[], failed: FailedCheck[],
 *   awaitingReview: string[] }} The names of the checks that reported and of those still running,
 *   the checks that block the commit, and the failing checks only a person can resolve: Argos's,
 *   while screenshot changes wait for review. Every reported check passed when none is in the other
 *   three.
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
    const isCheckRun = context.context === undefined;
    const run = context.checkSuite?.workflowRun;
    const check = {
      context,
      name: isCheckRun ? context.name : context.context,
      bucket: bucketOf(isCheckRun ? context.conclusion : context.state),
      at: isCheckRun ? (context.startedAt ?? '9999') : context.createdAt,
      workflow: run?.workflow.name,
      run: run?.databaseId,
    };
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
  const blocking = checks.filter(
    (check) => check.bucket === 'fail' || (check.bucket === 'cancel' && !failedRuns.has(check.run)),
  );
  const isArgos = (check) => /^argos\b/i.test(check.name);
  const namesOf = (list) => [...new Set(list.map((check) => check.name))];
  return {
    reported: namesOf(checks),
    pending: namesOf(checks.filter((check) => check.bucket === 'pending')),
    failed: blocking
      .filter((check) => !isArgos(check))
      .map((check) => ({
        name: check.name,
        state: check.bucket === 'cancel' ? 'cancelled' : 'failed',
        ...identityOf(check.context),
      })),
    awaitingReview: namesOf(blocking.filter(isArgos)),
  };
}
