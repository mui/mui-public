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
// A commit, with the time the fixer recorded an attempt at it, if it did.
const commit = (oid, attemptedAt = null) => ({
  oid,
  status: attemptedAt && { context: { createdAt: attemptedAt } },
});
const at = '2026-12-15T11:00:00Z';

function pullRequest({
  number = 42,
  checks = [checkRun('test', 'FAILURE')],
  history = [commit('a')],
  rebased = [],
  resumedAt = null,
  baseRefName = 'master',
} = {}) {
  return {
    number,
    url: `https://github.com/mui/material-ui/pull/${number}`,
    baseRefName,
    headRefName: `renovate/update-${number}`,
    headRefOid: history.at(-1).oid,
    resumes: {
      nodes: resumedAt ? [{ createdAt: resumedAt, label: { name: 'ai: paused' } }] : [],
    },
    history: { nodes: history.map((node) => ({ commit: node })) },
    rebases: { nodes: rebased.map((beforeCommit) => ({ beforeCommit })) },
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

  it('skips one that targets another branch', () => {
    expect(statusOf(pullRequest({ baseRefName: 'next' }))).toBe('not on the default branch');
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

  it('skips one an open fix pull request links', () => {
    const fixBodies = ['Extracted from https://github.com/mui/material-ui/pull/42.'];
    expect(statusOf(pullRequest(), { fixBodies })).toBe('a fix pull request is open');
    const unrelated = ['Fixes #42.', 'Extracted from https://github.com/mui/material-ui/pull/420.'];
    expect(statusOf(pullRequest(), { fixBodies: unrelated })).toBe('fixable');
  });

  it('skips a commit it already attempted', () => {
    expect(statusOf(pullRequest({ history: [commit('a', at)] }))).toBe(
      'already attempted at this commit',
    );
  });

  it("counts attempts at heads Renovate's rebases replaced", () => {
    expect(
      statusOf(pullRequest({ history: [commit('b')], rebased: [commit('a', at), null] })),
    ).toBe('fixable');
    const rebased = [commit('a', at), commit('b', at)];
    expect(statusOf(pullRequest({ history: [commit('c')], rebased }))).toBe('out of fix attempts');
  });

  it('counts attempts again from when a person removed the paused label', () => {
    const rebased = [commit('a', '2026-12-15T09:00:00Z'), commit('b', '2026-12-15T09:30:00Z')];
    expect(
      statusOf(pullRequest({ history: [commit('c')], rebased, resumedAt: '2026-12-15T10:00:00Z' })),
    ).toBe('fixable');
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
