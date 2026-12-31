import { Octokit } from '@octokit/rest';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { listPullRequests } from './pull-requests.mjs';

const HOUR = 60 * 60_000;

const checkRun = (
  name,
  conclusion,
  { run = 1, workflow = 'CI', startedAt = '2026-12-15T11:00:00Z', app = 'github-actions' } = {},
) => ({
  name,
  conclusion,
  startedAt,
  databaseId: 100 + run,
  detailsUrl: `https://example.com/${name}`,
  title: 'A title',
  summary: 'A summary',
  text: null,
  checkSuite: {
    app: { slug: app },
    // Only GitHub Actions check runs belong to a workflow run.
    workflowRun:
      app === 'github-actions' ? { databaseId: run, workflow: { name: workflow } } : null,
  },
});
const status = (context, state, targetUrl = null) => ({
  context,
  state,
  createdAt: '2026-12-15T11:00:00Z',
  targetUrl,
  description: 'A description',
});
// A commit, with the time the workflow recorded an attempt at it, if it did.
const commit = (oid, attemptedAt = null) => ({
  oid,
  status: attemptedAt && { context: { createdAt: attemptedAt } },
});
const at = '2026-12-15T11:00:00Z';

function node({
  checks = [checkRun('test', 'FAILURE')],
  history = [commit('a')],
  rebased = [],
  resumedAt = null,
  committedDate = '2026-12-15T11:30:00Z',
  totalCount = checks.length,
} = {}) {
  return {
    id: 'PR_1',
    number: 1,
    url: 'https://github.com/mui/mui-public/pull/1',
    isDraft: true,
    baseRefName: 'master',
    headRefName: 'code-infra-auditor/fix',
    headRefOid: history.at(-1).oid,
    resumes: {
      nodes: resumedAt ? [{ createdAt: resumedAt, label: { name: 'ai: paused' } }] : [],
    },
    history: { nodes: history.map((item) => ({ commit: item })) },
    rebases: { nodes: rebased.map((beforeCommit) => ({ beforeCommit })) },
    commits: {
      nodes: [
        {
          commit: { committedDate, statusCheckRollup: { contexts: { totalCount, nodes: checks } } },
        },
      ],
    },
  };
}

// Lists one pull request through a real client, served canned GitHub API responses: the GraphQL
// query's, and the base branch's rulesets, which require `test` unless told otherwise.
async function list(pullRequest, { required = ['test'] } = {}) {
  const requests = [];
  const github = new Octokit({
    request: {
      fetch: async (url, init) => {
        const body = init.body && JSON.parse(init.body);
        requests.push(body);
        return Response.json(
          body
            ? {
                data: {
                  repository: { defaultBranchRef: { name: 'master' } },
                  search: { nodes: [pullRequest] },
                },
              }
            : [
                {
                  type: 'required_status_checks',
                  parameters: {
                    required_status_checks: required.map((context) => ({ context })),
                  },
                },
              ],
        );
      },
    },
  });
  const result = await listPullRequests({
    github,
    owner: 'mui',
    repo: 'mui-public',
    search: 'author:app/code-infra-auditor',
    attemptStatus: 'auditor-shepherd',
    maxAttempts: 2,
    timeoutMs: HOUR,
  });
  return { ...result, pullRequest: result.pullRequests[0], requests };
}

describe('listPullRequests', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse('2026-12-15T12:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('searches the open pull requests, oldest first, leaving out paused ones', async () => {
    const { defaultBranch, requests } = await list(node());
    expect(defaultBranch).toBe('master');
    expect(requests[0].variables.search).toBe(
      'repo:mui/mui-public is:pr is:open author:app/code-infra-auditor -label:"ai: paused" sort:created-asc',
    );
  });

  it('passes once every check, the required ones included, passed', async () => {
    const { pullRequest } = await list(node({ checks: [checkRun('test', 'SUCCESS')] }));
    expect(pullRequest).toMatchObject({ checks: 'passing', pending: [], failed: [], missing: [] });
  });

  it("doesn't count the workflow's own attempt status as a check", async () => {
    const attempt = status('auditor-shepherd', 'SUCCESS');
    const { pullRequest } = await list(node({ checks: [attempt] }), { required: [] });
    expect(pullRequest).toMatchObject({ checks: 'pending', pending: [] });
  });

  it("passes when only Argos's screenshot review waits", async () => {
    const argos = status('argos', 'FAILURE', 'https://app.argos-ci.com/mui/mui-public/builds/1');
    const { pullRequest } = await list(node({ checks: [checkRun('test', 'SUCCESS'), argos] }));
    expect(pullRequest.checks).toBe('passing');
  });

  it('lists the failed checks', async () => {
    const { pullRequest } = await list(node());
    expect(pullRequest).toMatchObject({ checks: 'failing', attempts: 'available', sha: 'a' });
    expect(pullRequest.failed.map((check) => check.name)).toEqual(['test']);
  });

  it('waits for a required check until the timeout, then treats it as missing', async () => {
    const checks = [checkRun('lint', 'SUCCESS')];
    expect((await list(node({ checks }))).pullRequest).toMatchObject({
      checks: 'pending',
      pending: ['test'],
      missing: [],
    });
    expect(
      (await list(node({ checks, committedDate: '2026-12-15T10:00:00Z' }))).pullRequest,
    ).toMatchObject({ checks: 'failing', pending: [], missing: ['test'] });
  });

  it('skips a commit it already attempted, and runs out after the attempts allowed', async () => {
    expect((await list(node({ history: [commit('a', at)] }))).pullRequest.attempts).toBe('tried');
    // Out of attempts wins, even when the last attempt left the head as is.
    expect(
      (await list(node({ history: [commit('a', at), commit('b', at)] }))).pullRequest.attempts,
    ).toBe('exhausted');
  });

  it('counts attempts at heads a force-push replaced', async () => {
    const rebased = [commit('a', at), null, commit('b', at)];
    expect((await list(node({ history: [commit('c')], rebased }))).pullRequest.attempts).toBe(
      'exhausted',
    );
  });

  it('counts attempts again from when a person removed the paused label', async () => {
    const history = [commit('a', '2026-12-15T09:00:00Z'), commit('b', '2026-12-15T09:30:00Z')];
    expect(
      (await list(node({ history, resumedAt: '2026-12-15T10:00:00Z' }))).pullRequest.attempts,
    ).toBe('available');
  });
});

describe('listPullRequests, reading checks', () => {
  // The pull request with these checks, on a branch that requires none.
  const withChecks = async (...checks) =>
    (await list(node({ checks }), { required: [] })).pullRequest;
  const failedNames = (pullRequest) => pullRequest.failed.map((check) => check.name);

  it('lists failing check runs and commit statuses alike', async () => {
    const pullRequest = await withChecks(
      checkRun('test', 'FAILURE'),
      status('ci/circleci: lint', 'ERROR'),
      checkRun('build', 'SUCCESS'),
    );
    expect(failedNames(pullRequest)).toEqual(['test', 'ci/circleci: lint']);
    expect(pullRequest.pending).toEqual([]);
  });

  it('passes skipped and neutral checks', async () => {
    expect(await withChecks(checkRun('a', 'SKIPPED'), checkRun('b', 'NEUTRAL'))).toMatchObject({
      checks: 'passing',
      failed: [],
    });
  });

  it('treats a check run without a conclusion and a pending status as running', async () => {
    expect(
      await withChecks(checkRun('test', null), status('ci/circleci: lint', 'PENDING')),
    ).toMatchObject({ checks: 'pending', pending: ['test', 'ci/circleci: lint'] });
  });

  it('ignores a job cancelled because a job of its run failed', async () => {
    const pullRequest = await withChecks(
      checkRun('test (1)', 'FAILURE', { run: 7 }),
      checkRun('test (2)', 'CANCELLED', { run: 7 }),
    );
    expect(failedNames(pullRequest)).toEqual(['test (1)']);
  });

  it('counts a cancelled job as blocking when nothing in its run failed', async () => {
    expect((await withChecks(checkRun('test', 'CANCELLED'))).failed).toMatchObject([
      { name: 'test', state: 'cancelled' },
    ]);
  });

  it('reads only the latest run of a check, a run not started yet included', async () => {
    const pullRequest = await withChecks(
      checkRun('test', 'SUCCESS', { startedAt: '2026-12-15T11:00:00Z' }),
      checkRun('test', 'FAILURE', { startedAt: '2026-12-15T10:00:00Z' }),
      checkRun('lint', null, { startedAt: null }),
      checkRun('lint', 'SUCCESS', { startedAt: '2026-12-15T10:00:00Z' }),
    );
    expect(pullRequest).toMatchObject({ checks: 'pending', failed: [], pending: ['lint'] });
  });

  it('keeps a failing job apart from a passing job of the same name in another workflow', async () => {
    const pullRequest = await withChecks(
      checkRun('test', 'SUCCESS', { workflow: 'Stand-in' }),
      checkRun('test', 'FAILURE', { run: 2 }),
    );
    expect(pullRequest.failed).toMatchObject([{ name: 'test', job: { jobId: 102 } }]);
  });

  it('keeps a commit status apart from a check run of the same name', async () => {
    const pullRequest = await withChecks(
      checkRun('test', 'FAILURE', { app: 'vercel', startedAt: '2026-12-15T10:00:00Z' }),
      status('test', 'SUCCESS'),
    );
    expect(failedNames(pullRequest)).toEqual(['test']);
  });

  it("doesn't pass a commit with more checks than it reads", async () => {
    const { pullRequest } = await list(
      node({ checks: [checkRun('test', 'SUCCESS')], totalCount: 101 }),
      { required: [] },
    );
    expect(pullRequest).toMatchObject({ checks: 'pending', pending: [], failed: [] });
  });

  it("finds each failing check's log", async () => {
    const pullRequest = await withChecks(
      checkRun('test', 'FAILURE'),
      status('ci/circleci: lint', 'FAILURE', 'https://app.circleci.com/workflow/w-1/job/j-2'),
      status(
        'netlify/deploy-preview',
        'FAILURE',
        'https://app.netlify.com/projects/mui/deploys/0123456789abcdef01234567',
      ),
      checkRun('vercel', 'FAILURE', { app: 'vercel' }),
    );
    expect(pullRequest.failed).toEqual([
      {
        name: 'test',
        state: 'failed',
        provider: 'github-actions',
        url: 'https://example.com/test',
        description: 'A title',
        job: { provider: 'github-actions', jobId: 101 },
      },
      {
        name: 'ci/circleci: lint',
        state: 'failed',
        provider: 'circleci',
        url: 'https://app.circleci.com/workflow/w-1/job/j-2',
        description: 'A description',
        job: { provider: 'circleci', workflowId: 'w-1', jobId: 'j-2' },
      },
      {
        name: 'netlify/deploy-preview',
        state: 'failed',
        provider: 'netlify',
        url: 'https://app.netlify.com/projects/mui/deploys/0123456789abcdef01234567',
        description: 'A description',
        job: { provider: 'netlify', deployId: '0123456789abcdef01234567' },
      },
      {
        name: 'vercel',
        state: 'failed',
        provider: 'other',
        url: 'https://example.com/vercel',
        description: 'A title\n\nA summary',
        job: null,
      },
    ]);
  });
});
