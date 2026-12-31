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
const attempted = (oid) => ({ oid, status: { context: { createdAt: '2026-12-15T11:00:00Z' } } });

function pullRequest({
  number,
  conclusion,
  history = [{ oid: 'a', status: null }],
  isDraft = true,
}) {
  return {
    id: `PR_${number}`,
    number,
    url: `https://github.com/mui/mui-public/pull/${number}`,
    isDraft,
    baseRefName: 'master',
    headRefName: `code-infra-auditor/fix-${number}`,
    headRefOid: history.at(-1).oid,
    resumes: { nodes: [] },
    history: { nodes: history.map((commit) => ({ commit })) },
    rebases: { nodes: [] },
    commits: {
      nodes: [
        {
          commit: {
            committedDate: new Date().toISOString(),
            statusCheckRollup: { contexts: { nodes: [checkRun('test', conclusion)] } },
          },
        },
      ],
    },
  };
}

describe('scan', () => {
  it('marks passing and given-up drafts ready, pauses given-up ones, picks the oldest failing one', async () => {
    // A real client, served canned GitHub API responses; the search lists the oldest first.
    const github = new Octokit({
      request: {
        fetch: async (url, init) =>
          Response.json(
            init.body
              ? {
                  data: {
                    repository: { defaultBranchRef: { name: 'master' } },
                    search: {
                      nodes: [
                        pullRequest({ number: 2, conclusion: 'SUCCESS' }),
                        pullRequest({ number: 5, conclusion: 'SUCCESS', isDraft: false }),
                        pullRequest({
                          number: 4,
                          conclusion: 'FAILURE',
                          history: [attempted('a'), attempted('b')],
                        }),
                        pullRequest({ number: 3, conclusion: 'FAILURE' }),
                        pullRequest({ number: 1, conclusion: 'FAILURE' }),
                      ],
                    },
                  },
                }
              : [],
          ),
      },
    });
    const result = await scan({
      github,
      owner: 'mui',
      repo: 'mui-public',
      maxAttempts: 2,
      timeoutMs: 60 * 60_000,
      log: () => {},
    });
    expect(result.ready).toEqual(['PR_2', 'PR_4']);
    expect(result.pause).toEqual([4]);
    expect(result.failing).toMatchObject({
      number: 3,
      branch: 'code-infra-auditor/fix-3',
      sha: 'a',
      missing: [],
    });
    expect(result.failing?.failed[0]).toMatchObject({
      name: 'test',
      job: { provider: 'github-actions', jobId: 11 },
    });
  });
});
