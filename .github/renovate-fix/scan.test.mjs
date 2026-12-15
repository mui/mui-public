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
    url: `https://github.com/mui/material-ui/pull/${number}`,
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
    const argos = {
      context: 'argos',
      state: 'FAILURE',
      createdAt: '2026-12-15T11:00:00Z',
      targetUrl: 'https://app.argos-ci.com/mui/material-ui/builds/1',
    };
    expect(statusOf(pullRequest({ checks: [argos] }))).toBe('not failing');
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
    const unrelated = ['Fixes #42.', 'Extracted from https://github.com/mui/material-ui/pull/420.'];
    expect(statusOf(pullRequest(), { fixBodies: unrelated })).toBe('fixable');
  });

  it('skips a commit it already attempted', () => {
    expect(statusOf(pullRequest({ history: [commit('a', { attempted: true })] }))).toBe(
      'already attempted at this commit',
    );
  });
});

describe('scan', () => {
  it('returns the first fixable pull request the search lists, oldest first', async () => {
    // A real client, served a canned GitHub API response.
    const github = new Octokit({
      request: {
        fetch: async () =>
          Response.json({
            data: {
              repository: { defaultBranchRef: { name: 'master' } },
              fixes: {
                nodes: [{ body: 'Extracted from https://github.com/mui/material-ui/pull/11.' }],
              },
              search: {
                nodes: [
                  pullRequest({ number: 11 }),
                  pullRequest({ number: 13 }),
                  pullRequest({ number: 12 }),
                ],
              },
            },
          }),
      },
    });
    const failing = await scan({
      github,
      owner: 'mui',
      repo: 'material-ui',
      maxAttempts: 2,
      log: () => {},
    });
    expect(failing).toMatchObject({ number: 13, branch: 'renovate/update-13', sha: 'a' });
    expect(failing?.failed.map((check) => check.name)).toEqual(['test']);
  });
});
