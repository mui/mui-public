import { describe, it, expect } from 'vitest';
import { decide } from './scan.mjs';

const HOUR = 60 * 60_000;
const now = Date.parse('2026-12-15T12:00:00Z');
const options = { required: ['test'], maxAttempts: 2, timeoutMs: HOUR, now };

const checkRun = (name, conclusion, extra = {}) => ({
  name,
  conclusion,
  startedAt: '2026-12-15T11:00:00Z',
  checkSuite: { workflowRun: { databaseId: extra.run ?? 1, workflow: { name: 'CI' } } },
});
const status = (context, state) => ({
  context,
  state,
  createdAt: '2026-12-15T11:00:00Z',
});
const commit = (
  oid,
  { author = 'code-infra-auditor[bot]', parents = 1, attempted = false } = {},
) => ({
  commit: {
    oid,
    parents: { totalCount: parents },
    authors: { nodes: [{ user: { login: author } }] },
    status: attempted ? { context: { state: 'SUCCESS' } } : null,
  },
});

function pullRequest({
  checks,
  history = [commit('a')],
  isDraft = true,
  draftChanges = 0,
  committedDate = '2026-12-15T11:30:00Z',
}) {
  return {
    isDraft,
    headRefOid: history.at(-1).commit.oid,
    draftChanges: { filteredCount: draftChanges },
    history: { nodes: history },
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

  it("doesn't count a person's merge commit as taking it over", () => {
    const history = [commit('a'), commit('b', { author: 'octocat', parents: 2 })];
    expect(
      decide(pullRequest({ checks: [checkRun('test', 'SUCCESS')], history }), options),
    ).toEqual({ status: 'passing', ready: true });
  });

  it('hands a failing pull request to the agent with its failed checks', () => {
    const checks = [checkRun('test', 'FAILURE'), status('ci/circleci: lint', 'ERROR')];
    expect(decide(pullRequest({ checks }), options)).toEqual({
      status: 'fixable',
      ready: false,
      failed: ['test', 'ci/circleci: lint'],
      missing: [],
    });
  });

  it('ignores a job cancelled because a job of its run failed', () => {
    const checks = [checkRun('test', 'FAILURE'), checkRun('test (2)', 'CANCELLED')];
    expect(decide(pullRequest({ checks }), options).failed).toEqual(['test']);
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
