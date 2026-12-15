// Writes the logs of a commit's failing CI checks to a folder, for workflows that hand them to an
// agent. Dependency-free, so a workflow runs it from a sparse checkout of this folder without
// installing anything.
import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { fetchNetlifyLog } from './netlify.mjs';

const TIMEOUT_MS = 30_000;
const FAILED_CONCLUSIONS = ['failure', 'timed_out', 'action_required', 'startup_failure'];

/**
 * @typedef {object} CheckLog
 * @property {string} repository `owner/name`.
 * @property {string} sha The commit the check ran on.
 * @property {string} name The check run's name or the status's context.
 * @property {'github-actions' | 'circleci' | 'netlify' | 'other'} provider
 * @property {'failed' | 'cancelled' | 'pending'} state
 * @property {string | null} url The check's details link.
 * @property {string} description The status description or check run title, when there is one.
 * @property {string | null} log The log's path, relative to the output folder.
 * @property {string} [error] Why the log couldn't be fetched.
 */

/**
 * A CI job whose log can be fetched, whatever led to it: a commit's check, or a provider's run
 * history.
 * @typedef {{ provider: 'github-actions', repository: string, jobId: number }
 *   | { provider: 'circleci', projectSlug: string, jobNumber: number }
 *   | { provider: 'netlify', deployId: string, sha: string }} JobRef
 */

/**
 * @param {string | URL} url
 * @param {RequestInit} [init]
 */
async function request(url, init = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) {
    // Log URLs may be signed: keep them out of errors.
    throw new Error(`HTTP ${response.status} from ${new URL(response.url || url).host}`);
  }
  return response;
}

/**
 * @param {string} token
 */
function github(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  // Job logs redirect to blob storage; fetch drops the Authorization header on the way.
  /** @param {string} route */
  return (route) => request(`https://api.github.com/${route}`, { headers });
}

/**
 * @param {string | undefined} token
 */
function circleci(token) {
  // With a token, refuse redirects so it never reaches another host.
  /** @type {RequestInit} */
  const init = token ? { headers: { 'Circle-Token': token }, redirect: 'error' } : {};
  /** @param {string} route */
  return async (route) => (await request(`https://circleci.com/api/${route}`, init)).json();
}

/**
 * The job's log; for a CircleCI job, the output of its failed steps.
 * @param {JobRef} job
 * @param {{ githubApi: ReturnType<typeof github>, circleciApi: ReturnType<typeof circleci> }} apis
 * @returns {Promise<{ state?: 'cancelled', text: string }>}
 */
async function fetchJobLog(job, { githubApi, circleciApi }) {
  if (job.provider === 'github-actions') {
    return {
      text: await (
        await githubApi(`repos/${job.repository}/actions/jobs/${job.jobId}/logs`)
      ).text(),
    };
  }
  if (job.provider === 'netlify') {
    return { text: await fetchNetlifyLog(job.deployId, job.sha) };
  }
  // Only the v1.1 API serves step output.
  /** @type {{ status: string, steps: Array<{ name: string, actions: Array<{ failed?: boolean, status?: string, output_url?: string }> }> }} */
  const details = await circleciApi(
    `v1.1/project/${job.projectSlug.replace(/^gh\//, 'github/')}/${job.jobNumber}`,
  );
  if (details.status === 'canceled') {
    return { state: 'cancelled', text: 'CircleCI cancelled this job before it finished.' };
  }
  const failed = details.steps.flatMap((step) =>
    step.actions
      .filter(
        (action) =>
          (action.failed || ['failed', 'timedout'].includes(action.status ?? '')) &&
          action.output_url,
      )
      .map((action) => ({ name: step.name, outputUrl: /** @type {string} */ (action.output_url) })),
  );
  const chunks = await Promise.all(
    failed.map(async ({ name, outputUrl }) => {
      /** @type {Array<{ message: string }>} */
      const messages = await (await request(outputUrl)).json();
      return `STEP: ${name}\n${messages.map((item) => item.message).join('')}`;
    }),
  );
  return { text: chunks.join('\n') };
}

/**
 * @param {string} text
 * @param {number} tailLines
 */
function tail(text, tailLines) {
  const lines = stripVTControlCharacters(text)
    // GitHub Actions prefixes every line with a timestamp.
    .replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, '')
    .split('\n');
  return lines.slice(-tailLines).join('\n');
}

/**
 * Writes the logs of a commit's failing and cancelled checks to `out`, one file per check under
 * `logs/`, and an `index.json` listing every failing, cancelled and pending check.
 * @param {object} options
 * @param {string} options.repository `owner/name`.
 * @param {string} options.sha
 * @param {string[]} [options.checks] Only these checks, by name.
 * @param {string} options.out
 * @param {string} options.githubToken
 * @param {string} [options.circleciToken] Only needed for a private CircleCI project.
 * @param {number} [options.tailLines] Lines kept from the end of each log.
 * @returns {Promise<CheckLog[]>}
 */
export async function collectCiLogs({
  repository,
  sha,
  checks,
  out,
  githubToken,
  circleciToken,
  tailLines = 400,
}) {
  const githubApi = github(githubToken);
  const circleciApi = circleci(circleciToken);
  const apis = { githubApi, circleciApi };

  /** @typedef {{ id: number, name: string, status: string, conclusion: string | null, details_url: string | null, app: { slug: string } | null, output: { title: string | null, summary: string | null, text: string | null } }} CheckRun */
  /** @param {number} page @returns {Promise<{ total_count: number, check_runs: CheckRun[] }>} */
  const checkRunPage = (page) =>
    githubApi(`repos/${repository}/commits/${sha}/check-runs?per_page=100&page=${page}`).then(
      (response) => response.json(),
    );
  const first = await checkRunPage(1);
  const rest = await Promise.all(
    Array.from({ length: Math.ceil(first.total_count / 100) - 1 }, (_, index) =>
      checkRunPage(index + 2),
    ),
  );
  const runs = [first, ...rest].flatMap((page) => page.check_runs);

  /** @type {Array<{ check: Omit<CheckLog, 'log'>, fetch?: () => Promise<{ state?: 'cancelled', text: string }> }>} */
  const found = [];
  for (const run of runs) {
    /** @type {CheckLog['state'] | null} */
    let state = null;
    if (run.status !== 'completed') {
      state = 'pending';
    } else if (run.conclusion === 'cancelled') {
      state = 'cancelled';
    } else if (FAILED_CONCLUSIONS.includes(run.conclusion ?? '')) {
      state = 'failed';
    }
    if (!state) {
      continue;
    }
    const isActions = run.app?.slug === 'github-actions';
    const output = [run.output.summary, run.output.text].filter(Boolean).join('\n\n');
    found.push({
      check: {
        repository,
        sha,
        name: run.name,
        provider: isActions ? 'github-actions' : 'other',
        state,
        url: run.details_url,
        description: run.output.title ?? '',
      },
      fetch:
        state === 'pending'
          ? undefined
          : async () =>
              // A GitHub Actions check run's ID is its job's.
              isActions
                ? fetchJobLog({ provider: 'github-actions', repository, jobId: run.id }, apis)
                : { text: output },
    });
  }

  /** @type {{ statuses: Array<{ context: string, state: string, description: string | null, target_url: string | null }> }} */
  const { statuses } = await (
    await githubApi(`repos/${repository}/commits/${sha}/status?per_page=100`)
  ).json();
  for (const status of statuses) {
    if (!['failure', 'error', 'pending'].includes(status.state)) {
      continue;
    }
    const url = status.target_url;
    const circle = url?.match(/^https:\/\/app\.circleci\.com\/workflow\/([\w-]+)\/job\/([\w-]+)/);
    const netlify = url?.match(
      /^https:\/\/app\.netlify\.com\/(?:sites|projects)\/[^/]+\/deploys\/([a-f0-9]{24})/,
    );
    /** @type {CheckLog['state']} */
    const state = status.state === 'pending' ? 'pending' : 'failed';
    /** @type {(() => Promise<{ state?: 'cancelled', text: string }>) | undefined} */
    let fetchLog;
    if (state !== 'pending' && circle) {
      fetchLog = async () => {
        // The status links the job by its v2 ID; the log is read by project and job number.
        /** @type {{ items: Array<{ id: string, job_number?: number, project_slug: string }> }} */
        const jobs = await circleciApi(`v2/workflow/${circle[1]}/job`);
        const job = jobs.items.find((item) => item.id === circle[2]);
        if (!job?.job_number) {
          throw new Error('CircleCI does not list this job in its workflow');
        }
        return fetchJobLog(
          { provider: 'circleci', projectSlug: job.project_slug, jobNumber: job.job_number },
          apis,
        );
      };
    } else if (state !== 'pending' && netlify) {
      fetchLog = () => fetchJobLog({ provider: 'netlify', deployId: netlify[1], sha }, apis);
    }
    found.push({
      check: {
        repository,
        sha,
        name: status.context,
        provider: (circle && 'circleci') || (netlify && 'netlify') || 'other',
        state,
        url,
        description: status.description ?? '',
      },
      fetch: fetchLog,
    });
  }

  await mkdir(path.join(out, 'logs'), { recursive: true });
  const index = await Promise.all(
    found
      .filter(({ check }) => !checks || checks.includes(check.name))
      .map(async ({ check, fetch: fetchLog }, position) => {
        /** @type {CheckLog} */
        const entry = { ...check, log: null };
        if (!fetchLog) {
          return entry;
        }
        try {
          const { state, text } = await fetchLog();
          entry.state = state ?? entry.state;
          if (text.trim()) {
            // Prefixed with its position: two checks can share a name, or one once sanitized.
            entry.log = path.join(
              'logs',
              `${position + 1}-${check.name.replace(/[^\w.-]/g, '_')}.log`,
            );
            await writeFile(path.join(out, entry.log), `${tail(text, tailLines)}\n`);
          }
        } catch (error) {
          entry.error = error instanceof Error ? error.message : String(error);
        }
        return entry;
      }),
  );
  await writeFile(path.join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  return index;
}
