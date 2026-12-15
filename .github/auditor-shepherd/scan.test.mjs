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
  detailsUrl: null,
  title: null,
  checkSuite: {
    app: { slug: 'github-actions' },
    workflowRun: { databaseId: 1, workflow: { name: 'CI' } },
  },
});
// A commit, with the time the shepherd recorded an attempt at it, if it did.
const commit = (oid, attemptedAt = null) => ({
  commit: { oid, status: attemptedAt && { context: { createdAt: attemptedAt } } },
});

function pullRequest({
  number = 1,
  checks = [checkRun('test', 'FAILURE')],
  history = [commit('a')],
  resumedAt = null,
  isDraft = true,
  committedDate = '2026-12-15T11:30:00Z',
} = {}) {
  return {
    id: `PR_${number}`,
    number,
    isDraft,
    baseRefName: 'master',
    headRefName: `code-infra-auditor/fix-${number}`,
    headRefOid: history.at(-1).commit.oid,
    resumes: {
      nodes: resumedAt ? [{ createdAt: resumedAt, label: { name: 'ai: paused' } }] : [],
    },
    history: { nodes: history },
    commits: {
      nodes: [{ commit: { committedDate, statusCheckRollup: { contexts: { nodes: checks } } } }],
    },
  };
}

describe('decide', () => {
  it('passes once every check, the required ones included, passed', () => {
    expect(decide(pullRequest({ checks: [checkRun('test', 'SUCCESS')] }), options)).toMatchObject({
      checks: 'passing',
    });
  });

  it("passes when only Argos's screenshot review waits", () => {
    const argos = {
      context: 'argos',
      state: 'FAILURE',
      createdAt: '2026-12-15T11:00:00Z',
      targetUrl: 'https://app.argos-ci.com/mui/mui-public/builds/1',
    };
    expect(
      decide(pullRequest({ checks: [checkRun('test', 'SUCCESS'), argos] }), options),
    ).toMatchObject({ checks: 'passing' });
  });

  it('lists the failed checks', () => {
    const decision = decide(pullRequest(), options);
    expect(decision).toMatchObject({ checks: 'failing', attempts: 'available', missing: [] });
    expect(decision.failed.map((check) => check.name)).toEqual(['test']);
  });

  it('waits for a required check until the timeout, then treats it as failing', () => {
    const checks = [checkRun('lint', 'SUCCESS')];
    expect(decide(pullRequest({ checks }), options)).toMatchObject({ checks: 'pending' });
    expect(
      decide(pullRequest({ checks, committedDate: '2026-12-15T10:00:00Z' }), options),
    ).toMatchObject({ checks: 'failing', failed: [], missing: ['test'] });
  });

  it('skips a commit it already attempted, and runs out after the attempts allowed', () => {
    const at = '2026-12-15T11:00:00Z';
    expect(decide(pullRequest({ history: [commit('a', at)] }), options)).toMatchObject({
      attempts: 'tried',
    });
    // Out of attempts wins, even when the last attempt left the head as is.
    expect(
      decide(pullRequest({ history: [commit('a', at), commit('b', at)] }), options),
    ).toMatchObject({ attempts: 'exhausted' });
  });

  it('counts attempts again from when a person removed the paused label', () => {
    const history = [commit('a', '2026-12-15T09:00:00Z'), commit('b', '2026-12-15T09:30:00Z')];
    expect(
      decide(pullRequest({ history, resumedAt: '2026-12-15T10:00:00Z' }), options),
    ).toMatchObject({ attempts: 'available' });
  });
});

describe('scan', () => {
  it('marks passing drafts ready, pauses given-up ones, and picks the oldest failing one', async () => {
    const at = '2026-12-15T11:00:00Z';
    // A real client, served canned GitHub API responses; the search lists the oldest first.
    const github = new Octokit({
      request: {
        fetch: async (url, init) =>
          Response.json(
            init.body
              ? {
                  data: {
                    search: {
                      nodes: [
                        pullRequest({ number: 2, checks: [checkRun('test', 'SUCCESS')] }),
                        pullRequest({ number: 4, history: [commit('a', at), commit('b', at)] }),
                        pullRequest({ number: 3 }),
                        pullRequest({ number: 1 }),
                      ],
                    },
                  },
                }
              : [
                  {
                    type: 'required_status_checks',
                    parameters: { required_status_checks: [{ context: 'test' }] },
                  },
                ],
          ),
      },
    });
    const result = await scan({
      github,
      owner: 'mui',
      repo: 'mui-public',
      maxAttempts: 2,
      timeoutMs: HOUR,
      log: () => {},
    });
    expect(result.ready).toEqual(['PR_2', 'PR_4']);
    expect(result.pause).toEqual([4]);
    expect(result.failing).toMatchObject({
      number: 3,
      branch: 'code-infra-auditor/fix-3',
      sha: 'a',
    });
    expect(result.failing?.failed[0]).toMatchObject({
      name: 'test',
      job: { provider: 'github-actions', jobId: 11 },
    });
  });
});
