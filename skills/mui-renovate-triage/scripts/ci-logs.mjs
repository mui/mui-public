#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs, promisify, stripVTControlCharacters } from 'node:util';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { head: { type: 'string' } },
});
const [provider, repository, job, output] = positionals;
if (
  positionals.length !== 4 ||
  !['github', 'circleci', 'netlify'].includes(provider) ||
  !/^[\w.-]+\/[\w.-]+$/.test(repository) ||
  (provider === 'netlify' && !/^[a-f0-9]{24}$/i.test(job)) ||
  (provider === 'netlify' ? !/^[a-f0-9]{40}$/i.test(values.head ?? '') : values.head !== undefined)
) {
  throw new Error(
    'Usage: node ci-logs.mjs github|circleci OWNER/REPO JOB_ID_OR_URL OUTPUT\n' +
      '       node ci-logs.mjs netlify OWNER/REPO DEPLOY_ID OUTPUT --head SHA',
  );
}

/** Fetch provider JSON with a bounded network timeout. */
async function readJson(url, { circleToken, circleJob = false } = {}) {
  const response = await fetch(url, {
    headers: circleToken ? { 'Circle-Token': circleToken } : {},
    signal: AbortSignal.timeout(30_000),
    // Fetch can forward custom headers across origins.
    redirect: circleToken ? 'manual' : 'follow',
  });
  if (!response.ok) {
    // Output URLs may be signed; do not include them in errors or reports.
    const hint =
      circleJob && !circleToken && [401, 403, 404].includes(response.status)
        ? ' The project may be private; set CIRCLECI_TOKEN to a CircleCI personal API token.'
        : '';
    throw new Error(`CI log request failed: HTTP ${response.status}.${hint}`);
  }
  return response.json();
}

function resolveGitHubJobNumber(repository, job) {
  if (/^[1-9][0-9]*$/.test(job)) {
    return job;
  }
  const url = URL.parse(job);
  const match = url?.pathname.match(
    /^\/([\w.-]+\/[\w.-]+)\/actions\/runs\/[1-9][0-9]*\/job\/([1-9][0-9]*)\/?$/,
  );
  if (url?.origin !== 'https://github.com' || !match || url.username || url.password) {
    throw new Error('Pass a numeric GitHub Actions job ID or a GitHub Actions job URL.');
  }
  if (match[1].toLowerCase() !== repository.toLowerCase()) {
    throw new Error('GitHub Actions job URL does not match OWNER/REPO.');
  }
  return match[2];
}

async function resolveCircleJobNumber(repository, job, circleToken) {
  if (/^[1-9][0-9]*$/.test(job)) {
    return job;
  }
  const url = URL.parse(job);
  const match = url?.pathname.match(/^\/workflow\/([^/]+)\/job\/([^/]+)\/?$/);
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (
    url?.origin !== 'https://app.circleci.com' ||
    !match ||
    url.username ||
    url.password ||
    !uuid.test(match[1]) ||
    !uuid.test(match[2])
  ) {
    throw new Error('Pass a numeric CircleCI job ID or a CircleCI workflow job URL.');
  }
  const [, workflowId, jobId] = match;
  const jobsUrl = new URL(`https://circleci.com/api/v2/workflow/${workflowId}/job`);
  const pageTokens = new Set();
  for (;;) {
    // eslint-disable-next-line no-await-in-loop -- Each page supplies the next page token.
    const page = await readJson(jobsUrl.href, { circleToken, circleJob: true });
    const entry = page.items.find((item) => item.id === jobId.toLowerCase());
    if (entry) {
      const slug = String(entry.project_slug).toLowerCase();
      if (!['gh', 'github'].some((vcs) => slug === `${vcs}/${repository.toLowerCase()}`)) {
        throw new Error(
          'CircleCI job URL does not match OWNER/REPO. Pass the numeric job ID if the project uses a custom slug.',
        );
      }
      if (!Number.isSafeInteger(entry.job_number) || entry.job_number < 1) {
        throw new Error('CircleCI workflow returned an invalid job number.');
      }
      return entry.job_number;
    }
    const pageToken = page.next_page_token;
    if (!pageToken) {
      throw new Error('CircleCI job UUID was not found in the workflow.');
    }
    if (pageTokens.has(pageToken)) {
      throw new Error('CircleCI workflow repeated a pagination token.');
    }
    pageTokens.add(pageToken);
    jobsUrl.searchParams.set('page-token', pageToken);
  }
}

async function readGitHubToken() {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (token) {
    return token;
  }
  try {
    const { stdout } = await promisify(execFile)('gh', ['auth', 'token']);
    if (stdout.trim()) {
      return stdout.trim();
    }
  } catch {
    throw new Error('Set GH_TOKEN or GITHUB_TOKEN, or sign in with gh auth login.');
  }
  throw new Error('gh auth token returned no token. Sign in with gh auth login.');
}

/** Fetch Netlify JSON without exposing credentials or response bodies in errors. */
async function readNetlifyJson(url, token, label) {
  const response = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error(`Netlify ${label} failed: HTTP ${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`Netlify ${label} returned invalid JSON`);
  }
}

/** Retrieve a finished deployment's logs after verifying the inspected PR head. */
async function fetchNetlifyLogs(deployId, head) {
  const token = process.env.NETLIFY_AUTH_TOKEN || process.env.NETLIFY_ACCESS_CONTROL_TOKEN;
  const deploy = await readNetlifyJson(
    `https://api.netlify.com/api/v1/deploys/${deployId}`,
    token,
    'deployment metadata request',
  );
  if (deploy.id !== deployId || !deploy.site_id || deploy.commit_ref !== head) {
    throw new Error('Netlify deployment does not match the inspected head or lacks site metadata');
  }
  if (!['error', 'ready', 'rejected'].includes(deploy.state)) {
    throw new Error(`Netlify deployment is not finished (state: ${deploy.state})`);
  }
  const url = new URL('https://app.netlify.com/access-control/generate-access-control-token');
  url.search = new URLSearchParams({ deploy_id: deployId, site_id: deploy.site_id }).toString();
  // Public deploys allow an anonymous bearer value, but omitting the header returns HTTP 400.
  // Match the upstream example's interpolation when its credential variable is unset.
  const { accessControlToken } = await readNetlifyJson(
    url,
    token || 'undefined',
    'access-control token request',
  );
  if (typeof accessControlToken !== 'string' || !accessControlToken) {
    throw new Error('Netlify access-control token response lacks a token');
  }
  const result = await readDeploySocket({
    deploy_id: deployId,
    site_id: deploy.site_id,
    access_token: accessControlToken,
  });
  return {
    log: result.log,
    evidence: {
      deployId,
      siteId: deploy.site_id,
      head: deploy.commit_ref,
      state: deploy.state,
      endedBy: result.endedBy,
    },
  };
}

/** Read the external log stream, bounded by total time and inactivity after log messages. */
function readDeploySocket(payload) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket('wss://socketeer.services.netlify.com/build/logs');
    const lines = [];
    let idleTimer;
    let settled = false;
    const deadline = setTimeout(() => finish(new Error('Netlify log stream timed out')), 30_000);

    /** Close once and never report an empty or failed stream as successful. */
    function finish(error, endedBy) {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(deadline);
      clearTimeout(idleTimer);
      socket.close();
      const log = lines.join('\n');
      if (error || !log.trim()) {
        reject(error ?? new Error('Netlify log stream returned no log content'));
      } else {
        resolve({ log, endedBy });
      }
    }

    socket.addEventListener('open', () => socket.send(JSON.stringify(payload)));
    socket.addEventListener('error', () =>
      finish(new Error('Netlify log WebSocket connection failed')),
    );
    socket.addEventListener('close', (event) => {
      finish(
        event.code === 1000 ? undefined : new Error(`Netlify log WebSocket closed: ${event.code}`),
        'socket-close',
      );
    });
    socket.addEventListener('message', (event) => {
      if (settled) {
        return;
      }
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        finish(new Error('Netlify log stream returned invalid JSON'));
        return;
      }
      if (!data || typeof data !== 'object' || data.type === 'error') {
        finish(new Error('Netlify log stream returned an error response'));
        return;
      }
      if (typeof data.message !== 'string' || !data.message.trim()) {
        return;
      }
      lines.push(data.message);
      // Netlify may drop the socket without a close frame after this final build record.
      if (data.message.startsWith('Finished processing build request in ')) {
        finish(undefined, 'build-finished');
        return;
      }
      // The example defines no end marker. Finished deploys are read until a quiet period.
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => finish(undefined, 'idle-timeout'), 5_000);
    });
  });
}

let log;
let evidence;
if (provider === 'github') {
  const jobNumber = resolveGitHubJobNumber(repository, job);
  const response = await fetch(
    `https://api.github.com/repos/${repository}/actions/jobs/${jobNumber}/logs`,
    {
      headers: { Authorization: `Bearer ${await readGitHubToken()}` },
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!response.ok) {
    throw new Error(`GitHub Actions log request failed: HTTP ${response.status}.`);
  }
  log = await response.text();
} else if (provider === 'netlify') {
  const result = await fetchNetlifyLogs(job, values.head);
  log = result.log;
  evidence = result.evidence;
} else {
  const circleToken = process.env.CIRCLECI_TOKEN;
  const jobNumber = await resolveCircleJobNumber(repository, job, circleToken);
  const data = await readJson(
    `https://circleci.com/api/v1.1/project/github/${repository}/${jobNumber}`,
    {
      circleToken,
      circleJob: true,
    },
  );
  const actions = (data.steps ?? []).flatMap((step) =>
    (step.actions ?? [])
      .filter((action) => action.failed || ['failed', 'timedout'].includes(action.status))
      .map((action) => ({ name: step.name ?? 'unnamed', outputUrl: action.output_url })),
  );
  const chunks = await Promise.all(
    actions.map(async (action) => {
      const messages = action.outputUrl ? await readJson(action.outputUrl) : [];
      const content = stripVTControlCharacters(messages.map((item) => item.message ?? '').join(''));
      return content.trim() ? `\nSTEP: ${action.name}\n${content}` : '';
    }),
  );
  log = chunks.join('');
}
log = stripVTControlCharacters(log);
if (!log.trim()) {
  throw new Error('CI log retrieval returned no log content');
}
await mkdir(dirname(output), { recursive: true });
await writeFile(output, log);
// Candidates are search pointers; read context in the saved full log before diagnosing.
const candidates = log
  .split('\n')
  .map((text, index) => ({ line: index + 1, text }))
  .filter((item) => /error|failed|exception|assertion|timed? ?out/i.test(item.text))
  .slice(0, 20)
  .map((item) => ({ ...item, text: item.text.slice(0, 500) }));
process.stdout.write(
  `${JSON.stringify({ log: output, empty: false, ...evidence, candidates }, null, 2)}\n`,
);
