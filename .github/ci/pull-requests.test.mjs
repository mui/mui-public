import { Octokit } from '@octokit/rest';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { listPullRequests } from './pull-requests.mjs';

const HOUR = 60 * 60_000;

const checkRun = (name, conclusion) => ({
  name,
  conclusion,
  startedAt: '2026-12-15T11:00:00Z',
  databaseId: 11,
  detailsUrl: null,
  title: null,
  checkSuite: {
    app: { slug: 'github-actions' },
    workflowRun: { databaseId: 1, workflow: { name: 'CI' } },
  },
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
      nodes: [{ commit: { committedDate, statusCheckRollup: { contexts: { nodes: checks } } } }],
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
    const attempt = {
      context: 'auditor-shepherd',
      state: 'SUCCESS',
      createdAt: at,
      targetUrl: null,
    };
    const { pullRequest } = await list(node({ checks: [attempt] }), { required: [] });
    expect(pullRequest).toMatchObject({ checks: 'pending', pending: [] });
  });

  it("passes when only Argos's screenshot review waits", async () => {
    const argos = {
      context: 'argos',
      state: 'FAILURE',
      createdAt: at,
      targetUrl: 'https://app.argos-ci.com/mui/mui-public/builds/1',
    };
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
