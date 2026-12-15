// Writes a failing pull request and its failing checks' logs to a folder, for workflows that hand
// them to an agent. Dependency-free, so a workflow runs it from a sparse checkout of this folder
// without installing anything.
import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { fetchNetlifyLog } from './netlify.mjs';

const TIMEOUT_MS = 30_000;
// The agents' prompts say how many lines they get.
const TAIL_LINES = 400;

/** @typedef {import('./checks.mjs').FailedCheck} FailedCheck */
/** @typedef {import('./checks.mjs').JobRef} JobRef */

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
 * Fetches CI job logs for one repository.
 * @param {{ repository: string, sha: string, githubToken: string, circleciToken?: string }} options
 *   `owner/name`, the commit the jobs ran on, and the tokens. The CircleCI one is only needed for a
 *   private project.
 */
function logFetcher({ repository, sha, githubToken, circleciToken }) {
  const githubHeaders = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${githubToken}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  // With a token, refuse redirects so it never reaches another host.
  /** @type {RequestInit} */
  const circleciInit = circleciToken
    ? { headers: { 'Circle-Token': circleciToken }, redirect: 'error' }
    : {};
  /** @param {string} route */
  const circleci = async (route) =>
    (await request(`https://circleci.com/api/${route}`, circleciInit)).json();
  // Jobs of one CircleCI workflow are listed once, however many of them failed.
  /** @type {Map<string, Promise<{ items: Array<{ id: string, job_number?: number, project_slug: string }> }>>} */
  const workflowJobs = new Map();

  /**
   * The job's log; for a CircleCI job, the output of its failed steps.
   * @param {JobRef} job
   * @returns {Promise<{ state?: 'cancelled', text: string }>}
   */
  return async function fetchJobLog(job) {
    if (job.provider === 'github-actions') {
      // Job logs redirect to blob storage; fetch drops the Authorization header on the way.
      const response = await request(
        `https://api.github.com/repos/${repository}/actions/jobs/${job.jobId}/logs`,
        { headers: githubHeaders },
      );
      return { text: await response.text() };
    }
    if (job.provider === 'netlify') {
      return { text: await fetchNetlifyLog(job.deployId, sha) };
    }
    if (!workflowJobs.has(job.workflowId)) {
      workflowJobs.set(job.workflowId, circleci(`v2/workflow/${job.workflowId}/job`));
    }
    const listed = (await workflowJobs.get(job.workflowId)).items.find(
      (item) => item.id === job.jobId,
    );
    if (!listed?.job_number) {
      throw new Error('CircleCI does not list this job in its workflow');
    }
    // The v2 API knows the job by its ID, but only the v1.1 API serves step output.
    /** @type {{ status: string, steps: Array<{ name: string, actions: Array<{ failed?: boolean, status?: string, output_url?: string }> }> }} */
    const details = await circleci(
      `v1.1/project/${listed.project_slug.replace(/^gh\//, 'github/')}/${listed.job_number}`,
    );
    if (details.status === 'canceled') {
      return { state: 'cancelled', text: 'CircleCI cancelled this job before it finished.' };
    }
    const chunks = await Promise.all(
      details.steps.flatMap((step) =>
        step.actions
          .filter(
            (action) =>
              (action.failed || ['failed', 'timedout'].includes(action.status ?? '')) &&
              action.output_url,
          )
          .map(async (action) => {
            /** @type {Array<{ message: string }>} */
            const messages = await (
              await request(/** @type {string} */ (action.output_url))
            ).json();
            return `STEP: ${step.name}\n${messages.map((item) => item.message).join('')}`;
          }),
      ),
    );
    return { text: chunks.join('\n') };
  };
}

/**
 * @param {string} text
 */
function tail(text) {
  const lines = stripVTControlCharacters(text)
    // GitHub Actions prefixes every line with a timestamp.
    .replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, '')
    .split('\n');
  return lines.slice(-TAIL_LINES).join('\n');
}

/**
 * Writes `failing-pr.json`, the failing checks' logs under `logs/`, and an `index.json` of the
 * checks, to `out`. Throws once everything is written when a log couldn't be fetched: without it
 * the agent would guess.
 * @param {object} options
 * @param {string} options.repository `owner/name`.
 * @param {{ number: number, branch: string, sha: string, failed: FailedCheck[] }} options.failing
 *   The pull request a scan picked, with its failing checks as `summarizeChecks` returns them, and
 *   any other details for the agent.
 * @param {string} options.out
 * @param {string} options.githubToken
 * @param {string} [options.circleciToken] Only needed for a private CircleCI project.
 * @param {(message: string) => void} options.log
 */
export async function collectCiLogs({ repository, failing, out, githubToken, circleciToken, log }) {
  const fetchJobLog = logFetcher({ repository, sha: failing.sha, githubToken, circleciToken });
  await mkdir(path.join(out, 'logs'), { recursive: true });
  const index = await Promise.all(
    failing.failed.map(async ({ job, output, ...check }, position) => {
      /** @type {Omit<FailedCheck, 'job' | 'output'> & { log: string | null, error?: string }} */
      const entry = { ...check, log: null };
      try {
        const { state, text } = job ? await fetchJobLog(job) : { text: output };
        entry.state = state ?? entry.state;
        if (text.trim()) {
          // Prefixed with its position: two checks can share a name, or one once sanitized.
          entry.log = path.join(
            'logs',
            `${position + 1}-${check.name.replace(/[^\w.-]/g, '_')}.log`,
          );
          await writeFile(path.join(out, entry.log), `${tail(text)}\n`);
        }
      } catch (error) {
        entry.error = error instanceof Error ? error.message : String(error);
      }
      return entry;
    }),
  );
  await writeFile(
    path.join(out, 'failing-pr.json'),
    `${JSON.stringify({ ...failing, failed: failing.failed.map((check) => check.name) })}\n`,
  );
  await writeFile(path.join(out, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
  for (const entry of index) {
    log(`${entry.state} ${entry.name}: ${entry.log ?? entry.error ?? 'no log'}`);
  }
  const unfetched = index.filter((entry) => entry.error);
  if (unfetched.length > 0) {
    throw new Error(
      `Couldn't fetch the logs of ${unfetched.map((entry) => entry.name).join(', ')}`,
    );
  }
}
