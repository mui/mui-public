import { describe, it, expect } from 'vitest';
import { summarizeChecks } from './checks.mjs';

const checkRun = (
  name,
  conclusion,
  { run = 1, workflow = 'CI', startedAt = '2026-12-15T11:00:00Z', app = 'github-actions' } = {},
) => ({
  name,
  conclusion,
  startedAt,
  databaseId: 100 + run,
  detailsUrl: `https://example.com/${name}`,
  title: 'A title',
  summary: 'A summary',
  text: null,
  checkSuite: {
    app: { slug: app },
    workflowRun: { databaseId: run, workflow: { name: workflow } },
  },
});
const status = (context, state, targetUrl = null) => ({
  context,
  state,
  createdAt: '2026-12-15T11:00:00Z',
  targetUrl,
  description: 'A description',
});
const rollup = (...nodes) => ({ contexts: { nodes } });
const failedNames = (summary) => summary.failed.map((check) => check.name);

describe('summarizeChecks', () => {
  it('lists failing check runs and commit statuses alike', () => {
    const summary = summarizeChecks(
      rollup(
        checkRun('test', 'FAILURE'),
        status('ci/circleci: lint', 'ERROR'),
        checkRun('build', 'SUCCESS'),
      ),
    );
    expect(summary.reported).toEqual(['test', 'ci/circleci: lint', 'build']);
    expect(failedNames(summary)).toEqual(['test', 'ci/circleci: lint']);
    expect(summary.pending).toEqual([]);
  });

  it('passes skipped and neutral checks', () => {
    expect(summarizeChecks(rollup(checkRun('a', 'SKIPPED'), checkRun('b', 'NEUTRAL')))).toEqual({
      reported: ['a', 'b'],
      pending: [],
      failed: [],
      awaitingReview: [],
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
    expect(failedNames(summary)).toEqual(['test (1)']);
  });

  it('counts a cancelled job as blocking when nothing in its run failed', () => {
    expect(summarizeChecks(rollup(checkRun('test', 'CANCELLED'))).failed).toMatchObject([
      { name: 'test', state: 'cancelled' },
    ]);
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
    expect(summary).toMatchObject({ reported: ['test', 'lint'], failed: [], pending: ['lint'] });
  });

  it('keeps a failing job apart from a passing job of the same name in another workflow', () => {
    const summary = summarizeChecks(
      rollup(
        checkRun('test', 'SUCCESS', { workflow: 'Stand-in' }),
        checkRun('test', 'FAILURE', { run: 2 }),
      ),
    );
    expect(summary.failed).toMatchObject([{ name: 'test', job: { jobId: 102 } }]);
  });

  it('leaves out excluded commit statuses', () => {
    expect(
      summarizeChecks(rollup(status('auditor-shepherd', 'FAILURE'), checkRun('test', 'SUCCESS')), {
        exclude: ['auditor-shepherd'],
      }),
    ).toMatchObject({ reported: ['test'], failed: [] });
  });

  it("sets Argos's failure apart: only a person can resolve it", () => {
    const summary = summarizeChecks(
      rollup(checkRun('test', 'FAILURE'), status('argos', 'FAILURE')),
    );
    expect(failedNames(summary)).toEqual(['test']);
    expect(summary.awaitingReview).toEqual(['argos']);
  });

  it("finds each failing check's log", () => {
    const summary = summarizeChecks(
      rollup(
        checkRun('test', 'FAILURE'),
        status('ci/circleci: lint', 'FAILURE', 'https://app.circleci.com/workflow/w-1/job/j-2'),
        status(
          'netlify/deploy-preview',
          'FAILURE',
          'https://app.netlify.com/projects/mui/deploys/0123456789abcdef01234567',
        ),
        checkRun('vercel', 'FAILURE', { app: 'vercel' }),
      ),
    );
    expect(summary.failed).toEqual([
      {
        name: 'test',
        state: 'failed',
        provider: 'github-actions',
        url: 'https://example.com/test',
        description: 'A title',
        job: { provider: 'github-actions', jobId: 101 },
        output: '',
      },
      {
        name: 'ci/circleci: lint',
        state: 'failed',
        provider: 'circleci',
        url: 'https://app.circleci.com/workflow/w-1/job/j-2',
        description: 'A description',
        job: { provider: 'circleci', workflowId: 'w-1', jobId: 'j-2' },
        output: '',
      },
      {
        name: 'netlify/deploy-preview',
        state: 'failed',
        provider: 'netlify',
        url: 'https://app.netlify.com/projects/mui/deploys/0123456789abcdef01234567',
        description: 'A description',
        job: { provider: 'netlify', deployId: '0123456789abcdef01234567' },
        output: '',
      },
      {
        name: 'vercel',
        state: 'failed',
        provider: 'other',
        url: 'https://example.com/vercel',
        description: 'A title',
        job: null,
        output: 'A summary',
      },
    ]);
  });
});
