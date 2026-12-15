#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs, promisify, stripVTControlCharacters } from 'node:util';
import { fetchNetlifyLogs } from './netlify-logs.mjs';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { head: { type: 'string' } },
});
const [provider, repository, job, output] = positionals;
if (
  positionals.length !== 4 ||
  !['github', 'circleci', 'netlify'].includes(provider) ||
  !/^[\w.-]+\/[\w.-]+$/.test(repository) ||
  !(provider === 'netlify' ? /^[a-f0-9]{24}$/i : /^[1-9][0-9]*$/).test(job) ||
  (provider === 'netlify' ? !/^[a-f0-9]{40}$/i.test(values.head ?? '') : values.head !== undefined)
) {
  throw new Error(
    'Usage: node ci-logs.mjs github|circleci OWNER/REPO JOB_ID OUTPUT\n' +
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

let log;
let evidence;
if (provider === 'github') {
  const response = await fetch(
    `https://api.github.com/repos/${repository}/actions/jobs/${job}/logs`,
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
  const data = await readJson(`https://circleci.com/api/v1.1/project/github/${repository}/${job}`, {
    circleToken: process.env.CIRCLECI_TOKEN,
    circleJob: true,
  });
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
