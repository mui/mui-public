import { describe, it, expect } from 'vitest';
import { decide } from './scan.mjs';

const options = { defaultBranch: 'master', maxAttempts: 2, fixBodies: [] };

const checkRun = (name, conclusion) => ({
  name,
  conclusion,
  startedAt: '2026-12-15T11:00:00Z',
  checkSuite: { workflowRun: { databaseId: 1, workflow: { name: 'CI' } } },
});
const commit = (oid, { author = null, parents = 1, attempted = false } = {}) => ({
  oid,
  parents: { totalCount: parents },
  authors: { nodes: [{ user: author && { login: author } }] },
  status: attempted ? { context: { state: 'SUCCESS' } } : null,
});

function pullRequest({
  checks = [checkRun('test', 'FAILURE')],
  history = [commit('a')],
  replaced = [],
  labels = [],
  baseRefName = 'master',
} = {}) {
  return {
    number: 42,
    baseRefName,
    headRefOid: history.at(-1).oid,
    labels: { nodes: labels.map((name) => ({ name })) },
    history: { nodes: history.map((node) => ({ commit: node })) },
    pushes: { nodes: replaced.map((beforeCommit) => ({ beforeCommit })) },
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: checks } } } }] },
  };
}

describe('decide', () => {
  it('picks a pull request whose checks failed', () => {
    expect(decide(pullRequest(), options)).toEqual({ status: 'fixable', failed: ['test'] });
  });

  it('skips one that targets another branch', () => {
    expect(decide(pullRequest({ baseRefName: 'next' }), options).status).toBe(
      'not on the default branch',
    );
  });

  it('skips one on hold', () => {
    expect(decide(pullRequest({ labels: ['on hold'] }), options).status).toBe('on hold');
  });

  it('ignores Argos, which waits for a person to review screenshots', () => {
    expect(decide(pullRequest({ checks: [checkRun('argos', 'FAILURE')] }), options).status).toBe(
      'not failing',
    );
  });

  it('waits until every check finished', () => {
    const checks = [checkRun('test', 'FAILURE'), checkRun('build', null)];
    expect(decide(pullRequest({ checks }), options).status).toBe('checks still running');
  });

  it('skips one a person pushed to, but not for their merge commit', () => {
    expect(
      decide(pullRequest({ history: [commit('a'), commit('b', { author: 'octocat' })] }), options)
        .status,
    ).toBe('a person pushed to it');
    expect(
      decide(
        pullRequest({ history: [commit('a'), commit('b', { author: 'octocat', parents: 2 })] }),
        options,
      ).status,
    ).toBe('fixable');
  });

  it('skips one an open fix pull request links', () => {
    const fixBodies = ['Extracted from https://github.com/mui/material-ui/pull/42.'];
    expect(decide(pullRequest(), { ...options, fixBodies }).status).toBe(
      'a fix pull request is open',
    );
    expect(decide(pullRequest(), { ...options, fixBodies: ['Fixes #420'] }).status).toBe('fixable');
  });

  it('skips a commit it already attempted', () => {
    expect(
      decide(pullRequest({ history: [commit('a', { attempted: true })] }), options).status,
    ).toBe('already attempted at this commit');
  });

  it('counts attempts on heads Renovate force-pushed over', () => {
    const replaced = [commit('old1', { attempted: true }), commit('old2', { attempted: true })];
    expect(decide(pullRequest({ replaced }), options).status).toBe('out of fix attempts');
  });
});
