import { Octokit } from '@octokit/rest';
import { describe, it, expect } from 'vitest';
import { decide, scan } from './scan.mjs';

const options = { defaultBranch: 'master', maxAttempts: 2, fixBodies: [] };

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
const commit = (oid, { author = null, attempted = false } = {}) => ({
  oid,
  parents: { totalCount: 1 },
  authors: { nodes: [{ user: author && { login: author } }] },
  status: attempted ? { context: { state: 'SUCCESS' } } : null,
});

function pullRequest({
  number = 42,
  checks = [checkRun('test', 'FAILURE')],
  history = [commit('a')],
  labels = [],
  baseRefName = 'master',
} = {}) {
  return {
    number,
    createdAt: `2026-12-${number}T00:00:00Z`,
    baseRefName,
    headRefName: `renovate/update-${number}`,
    headRefOid: history.at(-1).oid,
    labels: { nodes: labels.map((name) => ({ name })) },
    history: { nodes: history.map((node) => ({ commit: node })) },
    pushes: { nodes: [] },
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: checks } } } }] },
  };
}
const statusOf = (pr, overrides = {}) => decide(pr, { ...options, ...overrides }).status;

describe('decide', () => {
  it('picks a pull request whose checks failed', () => {
    const decision = decide(pullRequest(), options);
    expect(decision.status).toBe('fixable');
    expect(decision.failed?.map((check) => check.name)).toEqual(['test']);
  });

  it('skips one that targets another branch, or that a person put on hold', () => {
    expect(statusOf(pullRequest({ baseRefName: 'next' }))).toBe('not on the default branch');
    expect(statusOf(pullRequest({ labels: ['on hold'] }))).toBe('on hold');
  });

  it("doesn't count Argos, which waits for a person to review screenshots", () => {
    expect(statusOf(pullRequest({ checks: [checkRun('argos', 'FAILURE')] }))).toBe('not failing');
  });

  it('waits until every check finished', () => {
    const checks = [checkRun('test', 'FAILURE'), checkRun('build', null)];
    expect(statusOf(pullRequest({ checks }))).toBe('checks still running');
  });

  it('skips one a person pushed to', () => {
    const history = [commit('a'), commit('b', { author: 'octocat' })];
    expect(statusOf(pullRequest({ history }))).toBe('a person pushed to it');
  });

  it('skips one an open fix pull request links', () => {
    const fixBodies = ['Extracted from https://github.com/mui/material-ui/pull/42.'];
    expect(statusOf(pullRequest(), { fixBodies })).toBe('a fix pull request is open');
    expect(statusOf(pullRequest(), { fixBodies: ['Fixes #420'] })).toBe('fixable');
  });

  it('skips a commit it already attempted, and stops after the attempts allowed', () => {
    expect(statusOf(pullRequest({ history: [commit('a', { attempted: true })] }))).toBe(
      'already attempted at this commit',
    );
    const history = [commit('a', { attempted: true }), commit('b', { attempted: true })];
    expect(statusOf(pullRequest({ history }))).toBe('out of fix attempts');
  });
});

describe('scan', () => {
  it('returns the oldest fixable pull request, skipping one a fix is open for', async () => {
    const github = new Octokit({
      request: {
        fetch: async () =>
          new Response(
            JSON.stringify({
              data: {
                repository: { defaultBranchRef: { name: 'master' } },
                fixes: { nodes: [{ body: 'Extracted from #11.' }] },
                search: {
                  nodes: [
                    pullRequest({ number: 13 }),
                    pullRequest({ number: 11 }),
                    pullRequest({ number: 12 }),
                  ],
                },
              },
            }),
            { headers: { 'content-type': 'application/json' } },
          ),
      },
    });
    const failing = await scan({
      github,
      owner: 'mui',
      repo: 'material-ui',
      maxAttempts: 2,
      log: () => {},
    });
    expect(failing).toMatchObject({ number: 12, branch: 'renovate/update-12', sha: 'a' });
    expect(failing?.failed.map((check) => check.name)).toEqual(['test']);
  });
});
