#!/usr/bin/env node
// Writes the logs of a pull request's failing CI checks to a folder, for the auditor workflows.
// Dependency-free, so they run it from a sparse checkout of this folder and the Renovate triage
// skill's scripts, whose Netlify fetcher it shares, without installing anything.
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify, stripVTControlCharacters } from 'node:util';
import { fetchNetlifyLogs } from '../../skills/mui-renovate-triage/scripts/netlify-logs.mjs';

const TIMEOUT_MS = 30_000;
const FAILED_CONCLUSIONS = ['failure', 'timed_out', 'action_required', 'startup_failure'];

/**
 * @typedef {object} CheckLog
 * @property {string} name The check run's name or the status's context.
 * @property {'github-actions' | 'circleci' | 'netlify' | 'other'} provider
 * @property {'failed' | 'cancelled' | 'pending'} state
 * @property {string | null} url The check's details link.
 * @property {string} description The status description or check run title, when there is one.
 * @property {string | null} log The log's path, relative to the output folder.
 * @property {string} [error] Why the log couldn't be fetched.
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
 * The output of a CircleCI job's failed steps.
 * @param {ReturnType<typeof circleci>} api
 * @param {string} workflowId
 * @param {string} jobId
 */
async function circleciLog(api, workflowId, jobId) {
  /** @type {{ items: Array<{ id: string, job_number?: number, status: string, project_slug: string }> }} */
  const jobs = await api(`v2/workflow/${workflowId}/job`);
  const job = jobs.items.find((item) => item.id === jobId);
  if (!job) {
    throw new Error('CircleCI does not list this job in its workflow');
  }
  if (job.status === 'canceled') {
    return {
      state: /** @type {const} */ ('cancelled'),
      text: 'CircleCI cancelled this job before it finished.',
    };
  }
  // The v2 API knows the job by its ID, but only the v1.1 API serves step output.
  const [, organization, repository] = job.project_slug.split('/');
  /** @type {{ steps: Array<{ name: string, actions: Array<{ failed?: boolean, status?: string, output_url?: string }> }> }} */
  const details = await api(`v1.1/project/github/${organization}/${repository}/${job.job_number}`);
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
  return { state: /** @type {const} */ ('failed'), text: chunks.join('\n') };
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
 * Writes the logs of a pull request's failing and cancelled checks to `out`, one file per check
 * under `logs/`, and an `index.json` listing every failing, cancelled and pending check.
 * @param {object} options
 * @param {string} options.repository `owner/name`.
 * @param {number} options.pullRequest
 * @param {string} [options.sha] The commit to read the checks of, if not the pull request's head.
 * @param {string[]} [options.checks] Only these checks, by name.
 * @param {string} options.out
 * @param {string} options.githubToken
 * @param {string} [options.circleciToken] Only needed for a private CircleCI project.
 * @param {number} [options.tailLines] Lines kept from the end of each log.
 * @returns {Promise<CheckLog[]>}
 */
export async function collectCiLogs({
  repository,
  pullRequest,
  sha: commit,
  checks,
  out,
  githubToken,
  circleciToken,
  tailLines = 400,
}) {
  const api = github(githubToken);
  const circleciApi = circleci(circleciToken);
  const sha =
    commit ??
    /** @type {{ head: { sha: string } }} */ (
      await (await api(`repos/${repository}/pulls/${pullRequest}`)).json()
    ).head.sha;

  /** @typedef {{ id: number, name: string, status: string, conclusion: string | null, details_url: string | null, app: { slug: string } | null, output: { title: string | null, summary: string | null, text: string | null } }} CheckRun */
  /** @param {number} page @returns {Promise<{ total_count: number, check_runs: CheckRun[] }>} */
  const checkRunPage = (page) =>
    api(`repos/${repository}/commits/${sha}/check-runs?per_page=100&page=${page}`).then(
      (response) => response.json(),
    );
  const first = await checkRunPage(1);
  const rest = await Promise.all(
    Array.from({ length: Math.ceil(first.total_count / 100) - 1 }, (_, index) =>
      checkRunPage(index + 2),
    ),
  );
  const runs = [first, ...rest].flatMap((page) => page.check_runs);

  /** @type {Array<{ check: Omit<CheckLog, 'log'>, fetch?: () => Promise<{ state?: CheckLog['state'], text: string }> }>} */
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
    const check = {
      name: run.name,
      provider: /** @type {CheckLog['provider']} */ (isActions ? 'github-actions' : 'other'),
      state,
      url: run.details_url,
      description: run.output.title ?? '',
    };
    const output = [run.output.summary, run.output.text].filter(Boolean).join('\n\n');
    found.push({
      check,
      fetch:
        state === 'pending'
          ? undefined
          : async () => ({
              // A GitHub Actions check run's ID is its job's.
              text: isActions
                ? await (await api(`repos/${repository}/actions/jobs/${run.id}/logs`)).text()
                : output,
            }),
    });
  }

  /** @type {{ statuses: Array<{ context: string, state: string, description: string | null, target_url: string | null }> }} */
  const { statuses } = await (
    await api(`repos/${repository}/commits/${sha}/status?per_page=100`)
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
    const check = {
      name: status.context,
      provider: /** @type {CheckLog['provider']} */ (
        (circle && 'circleci') || (netlify && 'netlify') || 'other'
      ),
      state: /** @type {CheckLog['state']} */ (status.state === 'pending' ? 'pending' : 'failed'),
      url,
      description: status.description ?? '',
    };
    /** @type {(() => Promise<{ state?: CheckLog['state'], text: string }>) | undefined} */
    let fetchLog;
    if (check.state !== 'pending' && circle) {
      fetchLog = () => circleciLog(circleciApi, circle[1], circle[2]);
    } else if (check.state !== 'pending' && netlify) {
      fetchLog = async () => ({ text: (await fetchNetlifyLogs(netlify[1], sha)).log });
    }
    found.push({ check, fetch: fetchLog });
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string' },
      pr: { type: 'string' },
      out: { type: 'string', default: 'ci-logs' },
      'tail-lines': { type: 'string', default: '400' },
    },
  });
  if (
    !values.repo ||
    !/^[\w.-]+\/[\w.-]+$/.test(values.repo) ||
    !/^[1-9]\d*$/.test(values.pr ?? '')
  ) {
    throw new Error(
      'Usage: node ci-logs.mjs --repo OWNER/REPO --pr NUMBER [--out DIR] [--tail-lines N]',
    );
  }
  const githubToken =
    process.env.GH_TOKEN ||
    process.env.GITHUB_TOKEN ||
    (await promisify(execFile)('gh', ['auth', 'token'])).stdout.trim();
  const index = await collectCiLogs({
    repository: values.repo,
    pullRequest: Number(values.pr),
    out: values.out,
    githubToken,
    circleciToken: process.env.CIRCLECI_TOKEN,
    tailLines: Number(values['tail-lines']),
  });
  for (const entry of index) {
    const where = entry.log ? path.join(values.out, entry.log) : (entry.error ?? 'no log');
    process.stdout.write(`${entry.state}\t${entry.name}\t${where}\n`);
  }
}
