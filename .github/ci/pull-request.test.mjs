import { describe, it, expect } from 'vitest';
import { attemptedCommits, takenOver } from './pull-request.mjs';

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

describe('attemptedCommits', () => {
  it('lists the commits with the status, heads replaced by a force-push included', () => {
    const attempted = attemptedCommits(
      pullRequest(
        [commit('a', { attempted: true }), commit('b')],
        [commit('old', { attempted: true }), null],
      ),
    );
    expect([...attempted]).toEqual(['a', 'old']);
  });
});
