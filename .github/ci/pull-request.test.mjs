import { describe, it, expect } from 'vitest';
import { attemptStatus, takenOver } from './pull-request.mjs';

const commit = (
  oid,
  { author = 'code-infra-auditor[bot]', parents = 1, attempted = false } = {},
) => ({
  oid,
  parents: { totalCount: parents },
  authors: { nodes: [{ user: author && { login: author } }] },
  status: attempted ? { context: { state: 'SUCCESS' } } : null,
});
const pullRequest = (history, replaced = []) => ({
  headRefOid: history.at(-1).oid,
  history: { nodes: history.map((node) => ({ commit: node })) },
  pushes: { nodes: replaced.map((beforeCommit) => ({ beforeCommit })) },
});

describe('takenOver', () => {
  it("is false for an app's commits, with or without a GitHub user", () => {
    expect(takenOver(pullRequest([commit('a'), commit('b', { author: null })]))).toBe(false);
  });

  it('is true once a person pushed a commit', () => {
    expect(takenOver(pullRequest([commit('a'), commit('b', { author: 'octocat' })]))).toBe(true);
  });

  it("ignores a person's merge commit", () => {
    expect(
      takenOver(pullRequest([commit('a'), commit('b', { author: 'octocat', parents: 2 })])),
    ).toBe(false);
  });
});

describe('attemptStatus', () => {
  it('allows an attempt at a head it never attempted', () => {
    expect(attemptStatus(pullRequest([commit('a', { attempted: true }), commit('b')]), 2)).toBe(
      null,
    );
  });

  it('skips a head it already attempted', () => {
    expect(attemptStatus(pullRequest([commit('a', { attempted: true })]), 2)).toBe('tried');
  });

  it('counts heads a force-push replaced', () => {
    const replaced = [commit('old', { attempted: true }), null];
    expect(attemptStatus(pullRequest([commit('a', { attempted: true })], replaced), 2)).toBe(
      'exhausted',
    );
  });

  it('is out of attempts even when the last attempt left the head as is', () => {
    const history = [commit('a', { attempted: true }), commit('b', { attempted: true })];
    expect(attemptStatus(pullRequest(history), 2)).toBe('exhausted');
  });
});
