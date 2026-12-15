import { describe, it, expect } from 'vitest';
import { summarizeChecks } from './checks.mjs';

const checkRun = (
  name,
  conclusion,
  { run = 1, workflow = 'CI', startedAt = '2026-12-15T11:00:00Z' } = {},
) => ({
  name,
  conclusion,
  startedAt,
  checkSuite: { workflowRun: { databaseId: run, workflow: { name: workflow } } },
});
const status = (context, state, createdAt = '2026-12-15T11:00:00Z') => ({
  context,
  state,
  createdAt,
});
const rollup = (...nodes) => ({ contexts: { nodes } });

describe('summarizeChecks', () => {
  it('lists failing check runs and commit statuses alike', () => {
    expect(
      summarizeChecks(
        rollup(
          checkRun('test', 'FAILURE'),
          status('ci/circleci: lint', 'ERROR'),
          checkRun('build', 'SUCCESS'),
        ),
      ),
    ).toEqual({
      reported: ['test', 'ci/circleci: lint', 'build'],
      failed: ['test', 'ci/circleci: lint'],
      pending: [],
    });
  });

  it('passes skipped and neutral checks', () => {
    expect(summarizeChecks(rollup(checkRun('a', 'SKIPPED'), checkRun('b', 'NEUTRAL')))).toEqual({
      reported: ['a', 'b'],
      failed: [],
      pending: [],
    });
  });

  it('treats a check run without a conclusion and a pending status as running', () => {
    expect(
      summarizeChecks(rollup(checkRun('test', null), status('ci/circleci: lint', 'PENDING')))
        .pending,
    ).toEqual(['test', 'ci/circleci: lint']);
  });

  it('ignores a job cancelled because a job of its run failed', () => {
    const summary = summarizeChecks(
      rollup(
        checkRun('test (1)', 'FAILURE', { run: 7 }),
        checkRun('test (2)', 'CANCELLED', { run: 7 }),
      ),
    );
    expect(summary.failed).toEqual(['test (1)']);
  });

  it('counts a cancelled job as failing when nothing in its run failed', () => {
    expect(summarizeChecks(rollup(checkRun('test', 'CANCELLED'))).failed).toEqual(['test']);
  });

  it('reads only the latest run of a check, a run not started yet included', () => {
    const summary = summarizeChecks(
      rollup(
        checkRun('test', 'SUCCESS', { startedAt: '2026-12-15T11:00:00Z' }),
        checkRun('test', 'FAILURE', { startedAt: '2026-12-15T10:00:00Z' }),
        { ...checkRun('lint', null), startedAt: null },
        checkRun('lint', 'SUCCESS', { startedAt: '2026-12-15T10:00:00Z' }),
      ),
    );
    expect(summary).toEqual({ reported: ['test', 'lint'], failed: [], pending: ['lint'] });
  });

  it('fails a check when one of two workflows running a job of its name fails', () => {
    const summary = summarizeChecks(
      rollup(
        checkRun('test', 'SUCCESS', { workflow: 'Stand-in' }),
        checkRun('test', 'FAILURE', { run: 2 }),
      ),
    );
    expect(summary).toEqual({ reported: ['test'], failed: ['test'], pending: [] });
  });

  it('leaves out excluded commit statuses', () => {
    expect(
      summarizeChecks(rollup(status('auditor-shepherd', 'FAILURE'), checkRun('test', 'SUCCESS')), {
        exclude: ['auditor-shepherd'],
      }),
    ).toEqual({ reported: ['test'], failed: [], pending: [] });
  });
});
