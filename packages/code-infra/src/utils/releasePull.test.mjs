import { Octokit } from '@octokit/rest';
import { describe, expect, it } from 'vitest';
import { findReleasePull } from './releasePull.mjs';

const REPOSITORY = { owner: 'mui', repo: 'base-ui' };
const API_ROOT = 'https://api.github.com/repos/mui/base-ui';

/**
 * A real client on canned responses. A path that is not listed fails the request.
 *
 * @param {Record<string, unknown>} responses By path and page, relative to the repository
 */
function createOctokit(responses) {
  return new Octokit({
    log: { debug() {}, info() {}, warn() {}, error() {} },
    request: {
      /** @param {string} url */
      fetch: async (url) => {
        const { pathname, searchParams } = new URL(url);
        const path = pathname.slice(new URL(API_ROOT).pathname.length);
        const page = Number(searchParams.get('page') ?? 1);
        const pages = /** @type {unknown[] | undefined} */ (responses[path]);
        if (!pages) {
          return Response.json({ message: 'Not Found' }, { status: 404 });
        }
        /** @type {Record<string, string>} */
        const headers =
          page < pages.length ? { link: `<${API_ROOT}${path}?page=${page + 1}>; rel="next"` } : {};
        return Response.json(pages[page - 1], { headers });
      },
    },
  });
}

/**
 * @param {number} number
 * @param {string | null} mergedAt
 */
function createIssue(number, mergedAt) {
  return {
    number,
    updated_at: '2026-12-18T13:00:00Z',
    pull_request: { merged_at: mergedAt },
  };
}

/**
 * A pull request as REST API version 2026-03-10 returns it, without `merge_commit_sha`.
 *
 * @param {number} number
 */
function createPull(number) {
  return { number, title: `[release] #${number}`, merged: true, base: { ref: 'master' } };
}

describe('findReleasePull', () => {
  it('reads the merge commit from the event of the merge', async () => {
    const octokit = createOctokit({
      '/issues': [[createIssue(6576, '2026-12-18T12:42:07Z')]],
      '/pulls/6576': [createPull(6576)],
      '/issues/6576/events': [
        [
          { event: 'labeled', commit_id: null },
          { event: 'referenced', commit_id: 'an-unrelated-commit' },
          { event: 'merged', commit_id: 'the-merge-commit' },
          { event: 'closed', commit_id: null },
        ],
      ],
    });

    expect(await findReleasePull(octokit, REPOSITORY)).toMatchObject({
      number: 6576,
      merge_commit_sha: 'the-merge-commit',
    });
  });

  it('finds the event of the merge past the first page', async () => {
    const octokit = createOctokit({
      '/issues': [[createIssue(6576, '2026-12-18T12:42:07Z')]],
      '/pulls/6576': [createPull(6576)],
      '/issues/6576/events': [
        [{ event: 'labeled', commit_id: null }],
        [{ event: 'merged', commit_id: 'the-merge-commit' }],
      ],
    });

    expect(await findReleasePull(octokit, REPOSITORY)).toHaveProperty(
      'merge_commit_sha',
      'the-merge-commit',
    );
  });

  it('has no merge commit while GitHub has not recorded the merge', async () => {
    const octokit = createOctokit({
      '/issues': [[createIssue(6576, '2026-12-18T12:42:07Z')]],
      '/pulls/6576': [createPull(6576)],
      '/issues/6576/events': [[{ event: 'labeled', commit_id: null }]],
    });

    expect(await findReleasePull(octokit, REPOSITORY)).toHaveProperty('merge_commit_sha', null);
  });

  it('picks the pull request merged last and skips the ones closed without a merge', async () => {
    const octokit = createOctokit({
      '/issues': [
        [
          createIssue(3, null),
          createIssue(1, '2026-10-09T08:46:15Z'),
          createIssue(2, '2026-12-18T12:42:07Z'),
        ],
      ],
      '/pulls/2': [createPull(2)],
      '/issues/2/events': [[{ event: 'merged', commit_id: 'the-merge-commit' }]],
    });

    expect(await findReleasePull(octokit, REPOSITORY)).toHaveProperty('number', 2);
  });

  it('finds nothing when no pull request was merged', async () => {
    const octokit = createOctokit({ '/issues': [[createIssue(3, null)]] });

    expect(await findReleasePull(octokit, REPOSITORY)).toBe(null);
  });
});
