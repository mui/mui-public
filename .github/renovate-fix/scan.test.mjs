import { Octokit } from '@octokit/rest';
import { describe, it, expect } from 'vitest';
import { scan } from './scan.mjs';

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

function pullRequest({ number, checks = [checkRun('test', 'FAILURE')], baseRefName = 'master' }) {
  return {
    id: `PR_${number}`,
    number,
    url: `https://github.com/mui/material-ui/pull/${number}`,
    isDraft: false,
    baseRefName,
    headRefName: `renovate/update-${number}`,
    headRefOid: 'a',
    resumes: { nodes: [] },
    history: { nodes: [{ commit: { oid: 'a', status: null } }] },
    rebases: { nodes: [] },
    commits: {
      nodes: [
        {
          commit: {
            committedDate: new Date().toISOString(),
            statusCheckRollup: { contexts: { nodes: checks } },
          },
        },
      ],
    },
  };
}

// The scan through a real client, served canned GitHub API responses: Renovate's pull requests,
// oldest first, the App's fix pull requests' descriptions, and rulesets requiring no checks.
async function scanWith(pullRequests, fixBodies = []) {
  const github = new Octokit({
    request: {
      fetch: async (url, init) => {
        const body = init.body && JSON.parse(init.body);
        if (!body) {
          return Response.json([]);
        }
        return Response.json({
          data: body.query.includes('statusCheckRollup')
            ? {
                repository: { defaultBranchRef: { name: 'master' } },
                search: { nodes: pullRequests },
              }
            : { search: { nodes: fixBodies.map((text) => ({ body: text })) } },
        });
      },
    },
  });
  return scan({
    github,
    owner: 'mui',
    repo: 'material-ui',
    maxAttempts: 2,
    timeoutMs: 60 * 60_000,
    log: () => {},
  });
}

describe('scan', () => {
  it('picks the oldest failing pull request', async () => {
    const failing = await scanWith([pullRequest({ number: 12 }), pullRequest({ number: 11 })]);
    expect(failing).toMatchObject({ number: 12, branch: 'renovate/update-12', sha: 'a' });
    expect(failing?.failed.map((check) => check.name)).toEqual(['test']);
  });

  it('skips one on another branch, or with checks still running', async () => {
    const running = [checkRun('test', 'FAILURE'), checkRun('build', null)];
    expect(
      await scanWith([
        pullRequest({ number: 1, baseRefName: 'next' }),
        pullRequest({ number: 2, checks: running }),
      ]),
    ).toBe(null);
  });

  it('skips one an open fix pull request links by its full URL', async () => {
    const pullRequests = [pullRequest({ number: 42 })];
    expect(
      await scanWith(pullRequests, ['Extracted from https://github.com/mui/material-ui/pull/42.']),
    ).toBe(null);
    const unrelated = ['Fixes #42.', 'Extracted from https://github.com/mui/material-ui/pull/420.'];
    expect(await scanWith(pullRequests, unrelated)).toMatchObject({ number: 42 });
  });
});
