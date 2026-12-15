// Reads a repository's open pull requests with what a workflow that fixes them decides on: the
// state of their checks and how many fix attempts the workflow has left.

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

/**
 * @param {any} context A check run or a commit status.
 * @param {boolean} isCheckRun
 * @returns {JobRef | null}
 */
function jobOf(context, isCheckRun) {
  if (isCheckRun) {
    // A GitHub Actions check run's ID is its job's.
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

/**
 * @param {{ contexts: { totalCount?: number, nodes: any[] } } | null | undefined} rollup A commit's `statusCheckRollup`,
 *   as the query selects it.
 * @returns {{ reported: string[], pending: string[], failed: FailedCheck[] }} The names of the
 *   checks that reported and of those still running, and the checks that block the commit and a
 *   fix may resolve. Every reported check passed when none is pending or failed, Argos's aside.
 */
function summarizeChecks(rollup) {
  // Check runs and commit statuses alike, the latest of each name per workflow: two workflows can
  // run jobs of the same name, such as a real one and a no-op stand-in, and either failing fails
  // the check. A run that hasn't started yet is the latest.
  const latest = new Map();
  for (const context of rollup?.contexts.nodes ?? []) {
    const isCheckRun = context.context === undefined;
    const run = context.checkSuite?.workflowRun;
    const check = {
      context,
      isCheckRun,
      name: isCheckRun ? context.name : context.context,
      url: (isCheckRun ? context.detailsUrl : context.targetUrl) ?? null,
      bucket: bucketOf(isCheckRun ? context.conclusion : context.state),
      at: isCheckRun ? (context.startedAt ?? '9999') : context.createdAt,
      workflow: run?.workflow.name,
      run: run?.databaseId,
    };
    // A commit status and another app's check run can share a name without being the same check.
    const source = isCheckRun ? context.checkSuite?.app?.slug : 'status';
    const key = JSON.stringify([source, check.workflow, check.name]);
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
    (check) =>
      (check.bucket === 'fail' || (check.bucket === 'cancel' && !failedRuns.has(check.run))) &&
      !isArgos(check.url),
  );
  const namesOf = (list) => [...new Set(list.map((check) => check.name))];
  const pending = namesOf(checks.filter((check) => check.bucket === 'pending'));
  // Checks beyond the first page are unread, so the commit can't count as passing. Real pull
  // requests have about 20.
  const nodes = rollup?.contexts.nodes ?? [];
  if ((rollup?.contexts.totalCount ?? 0) > nodes.length) {
    pending.push(`${rollup?.contexts.totalCount} checks, more than are read`);
  }
  return {
    reported: namesOf(checks),
    pending,
    failed: blocking.map(({ context, isCheckRun, name, url, bucket }) => {
      const job = jobOf(context, isCheckRun);
      return {
        name,
        state: /** @type {const} */ (bucket === 'cancel' ? 'cancelled' : 'failed'),
        provider: job?.provider ?? 'other',
        url,
        // Another app's check run output stands in for a log.
        description: isCheckRun
          ? [context.title, ...(job ? [] : [context.summary, context.text])]
              .filter(Boolean)
              .join('\n\n')
          : (context.description ?? ''),
        job,
      };
    }),
  };
}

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
          # A commit has about 20 checks; only the first 100 are read.
          statusCheckRollup { contexts(first: 100) { totalCount nodes {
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
          } } }
        } } }
      }
    }
  }
}
fragment Attempt on Commit {
  oid
  status { context(name: $attemptStatus) { createdAt } }
}`;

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
 * @property {FailedCheck[]} failed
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

      // Oldest first, as GitHub lists timeline events.
      const resumedAt = pullRequest.resumes.nodes.findLast(
        (event) => event.label?.name === PAUSED_LABEL,
      )?.createdAt;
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
