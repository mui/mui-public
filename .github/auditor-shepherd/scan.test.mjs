import { Octokit } from '@octokit/rest';
import { describe, it, expect } from 'vitest';
import { decide, scan } from './scan.mjs';

const HOUR = 60 * 60_000;
const now = Date.parse('2026-12-15T12:00:00Z');
const options = { required: ['test'], maxAttempts: 2, timeoutMs: HOUR, now };

const checkRun = (name, conclusion) => ({
  name,
  conclusion,
  startedAt: '2026-12-15T11:00:00Z',
  databaseId: 11,
  detailsUrl: `https://github.com/mui/mui-public/actions/runs/1/job/11`,
  title: null,
  checkSuite: {
    app: { slug: 'github-actions' },
    workflowRun: { databaseId: 1, workflow: { name: 'CI' } },
  },
});
const commit = (oid, { author = 'code-infra-auditor[bot]', attempted = false } = {}) => ({
  commit: {
    oid,
    parents: { totalCount: 1 },
    authors: { nodes: [{ user: { login: author } }] },
    status: attempted ? { context: { state: 'SUCCESS' } } : null,
  },
});

function pullRequest({
  number = 1,
  checks,
  history = [commit('a')],
  isDraft = true,
  draftChanges = 0,
  committedDate = '2026-12-15T11:30:00Z',
}) {
  return {
    id: `PR_${number}`,
    number,
    isDraft,
    createdAt: `2026-12-1${number}T00:00:00Z`,
    baseRefName: 'master',
    headRefName: `code-infra-auditor/fix-${number}`,
    headRefOid: history.at(-1).commit.oid,
    draftChanges: { filteredCount: draftChanges },
    history: { nodes: history },
    pushes: { nodes: [] },
    commits: {
      nodes: [{ commit: { committedDate, statusCheckRollup: { contexts: { nodes: checks } } } }],
    },
  };
}

describe('decide', () => {
  it('marks a draft ready once its checks pass', () => {
    expect(decide(pullRequest({ checks: [checkRun('test', 'SUCCESS')] }), options)).toEqual({
      status: 'passing',
      ready: true,
    });
  });

  it('marks a draft ready when only Argos waits, for screenshot review', () => {
    const checks = [checkRun('test', 'SUCCESS'), checkRun('argos', 'FAILURE')];
    expect(decide(pullRequest({ checks }), options)).toEqual({ status: 'passing', ready: true });
  });

  it("doesn't mark a draft ready again after a person turned it back into one", () => {
    const decision = decide(
      pullRequest({ checks: [checkRun('test', 'SUCCESS')], draftChanges: 2 }),
      options,
    );
    expect(decision).toEqual({ status: 'passing', ready: false });
  });

  it('leaves a pull request a person pushed to alone, even when its checks pass', () => {
    const history = [commit('a'), commit('b', { author: 'octocat' })];
    expect(
      decide(pullRequest({ checks: [checkRun('test', 'SUCCESS')], history }), options),
    ).toEqual({ status: 'taken over', ready: false });
  });

  it('hands a failing pull request to the agent with its failed checks', () => {
    const decision = decide(pullRequest({ checks: [checkRun('test', 'FAILURE')] }), options);
    expect(decision).toMatchObject({ status: 'fixable', ready: false, missing: [] });
    expect(decision.failed?.map((check) => check.name)).toEqual(['test']);
  });

  it('waits for a required check until the timeout, then treats it as failing', () => {
    const checks = [checkRun('lint', 'SUCCESS')];
    expect(decide(pullRequest({ checks }), options)).toEqual({ status: 'pending', ready: false });
    expect(decide(pullRequest({ checks, committedDate: '2026-12-15T10:00:00Z' }), options)).toEqual(
      { status: 'fixable', ready: false, failed: [], missing: ['test'] },
    );
  });

  it('skips a commit it already attempted while attempts remain', () => {
    const history = [commit('a', { attempted: true })];
    expect(
      decide(pullRequest({ checks: [checkRun('test', 'FAILURE')], history }), options),
    ).toEqual({ status: 'tried', ready: false });
  });

  it('marks a draft ready once out of attempts, even when the last attempt left the head as is', () => {
    const history = [commit('a', { attempted: true }), commit('b', { attempted: true })];
    expect(
      decide(pullRequest({ checks: [checkRun('test', 'FAILURE')], history }), options),
    ).toEqual({ status: 'exhausted', ready: true });
  });
});

describe('scan', () => {
  // A real client, served canned GitHub API responses.
  function github(pullRequests) {
    const requests = [];
    const client = new Octokit({
      request: {
        fetch: async (url, init) => {
          const body = init.body ? JSON.parse(init.body) : null;
          requests.push({ url: String(url), body });
          let data;
          if (String(url).endsWith('/graphql')) {
            data = body.query.includes('markPullRequestReadyForReview')
              ? { data: { markPullRequestReadyForReview: { clientMutationId: null } } }
              : { data: { search: { nodes: pullRequests } } };
          } else {
            data = [
              {
                type: 'required_status_checks',
                parameters: { required_status_checks: [{ context: 'test' }] },
              },
            ];
          }
          return new Response(JSON.stringify(data), {
            headers: { 'content-type': 'application/json' },
          });
        },
      },
    });
    return { client, requests };
  }

  it('marks passing drafts ready and returns the oldest failing pull request', async () => {
    const { client, requests } = github([
      pullRequest({ number: 3, checks: [checkRun('test', 'FAILURE')] }),
      pullRequest({ number: 2, checks: [checkRun('test', 'SUCCESS')] }),
      pullRequest({ number: 1, checks: [checkRun('test', 'FAILURE')] }),
    ]);
    const failing = await scan({
      github: client,
      owner: 'mui',
      repo: 'mui-public',
      maxAttempts: 2,
      timeoutMs: HOUR,
      log: () => {},
    });
    expect(failing).toMatchObject({ number: 1, branch: 'code-infra-auditor/fix-1', sha: 'a' });
    expect(failing?.failed[0]).toMatchObject({
      name: 'test',
      job: { provider: 'github-actions', jobId: 11 },
    });
    const marked = requests
      .filter((entry) => entry.body?.query?.includes('markPullRequestReadyForReview'))
      .map((entry) => entry.body.variables.id);
    expect(marked).toEqual(['PR_2']);
  });
});
