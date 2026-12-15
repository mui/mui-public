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
 * @property {string} description The status's description, or the check run's title and, for an
 *   app other than GitHub Actions, its output, which stands in for a log.
 * @property {JobRef | null} job Where its log is, when it has one.
 */

/**
 * The GraphQL fragment `summarizeChecks` reads: select a commit's `statusCheckRollup { ...CheckRollup }`
 * and append this definition to the query. A commit has about 20 checks; only the first 100 are
 * read.
 */
export const CHECK_ROLLUP_FRAGMENT = `fragment CheckRollup on StatusCheckRollup {
  contexts(first: 100) { nodes {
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
  } }
}`;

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

// Argos's check fails while screenshot changes wait for a person's review, which no fix resolves.
const isArgos = (url) => url?.startsWith('https://app.argos-ci.com/') ?? false;

/** @returns {JobRef | null} */
function jobOf(context) {
  if (context.context === undefined) {
    // A check run. A GitHub Actions check run's ID is its job's.
    return context.checkSuite?.app?.slug === 'github-actions'
      ? { provider: 'github-actions', jobId: context.databaseId }
      : null;
  }
  const circle = context.targetUrl?.match(
    /^https:\/\/app\.circleci\.com\/workflow\/([\w-]+)\/job\/([\w-]+)/,
  );
  if (circle) {
    return { provider: 'circleci', workflowId: circle[1], jobId: circle[2] };
  }
  const netlify = context.targetUrl?.match(
    /^https:\/\/app\.netlify\.com\/(?:sites|projects)\/[^/]+\/deploys\/([a-f0-9]{24})/,
  );
  return netlify ? { provider: 'netlify', deployId: netlify[1] } : null;
}

/** @returns {Omit<FailedCheck, 'name' | 'state'>} */
function identityOf(context) {
  const job = jobOf(context);
  const isCheckRun = context.context === undefined;
  return {
    provider: job?.provider ?? 'other',
    url: (isCheckRun ? context.detailsUrl : context.targetUrl) ?? null,
    description: isCheckRun
      ? [context.title, ...(job ? [] : [context.summary, context.text])]
          .filter(Boolean)
          .join('\n\n')
      : (context.description ?? ''),
    job,
  };
}

/**
 * @param {{ contexts: { nodes: any[] } } | null | undefined} rollup A commit's `statusCheckRollup`,
 *   selected with the `CheckRollup` fragment.
 * @returns {{ reported: string[], pending: string[], failed: FailedCheck[] }} The names of the
 *   checks that reported and of those still running, and the checks that block the commit and a
 *   fix may resolve. Every reported check passed when none is pending or failed, Argos's aside.
 */
export function summarizeChecks(rollup) {
  // Check runs and commit statuses alike, the latest of each name per workflow: two workflows can
  // run jobs of the same name, such as a real one and a no-op stand-in, and either failing fails
  // the check. A run that hasn't started yet is the latest.
  const latest = new Map();
  for (const context of rollup?.contexts.nodes ?? []) {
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
  const namesOf = (list) => [...new Set(list.map((check) => check.name))];
  return {
    reported: namesOf(checks),
    pending: namesOf(checks.filter((check) => check.bucket === 'pending')),
    failed: blocking
      .map((check) => ({
        name: check.name,
        state: /** @type {const} */ (check.bucket === 'cancel' ? 'cancelled' : 'failed'),
        ...identityOf(check.context),
      }))
      .filter((check) => !isArgos(check.url)),
  };
}
