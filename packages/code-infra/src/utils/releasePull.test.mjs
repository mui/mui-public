import { describe, expect, it } from 'vitest';

import { findReleasePull } from './releasePull.mjs';

const REPOSITORY = { owner: 'mui', repo: 'test' };

/**
 * @param {number} number
 * @param {string} createdAt
 * @param {string | null} mergedAt
 * @param {string[]} labels
 */
function pull(number, createdAt, mergedAt, labels = ['release']) {
  return {
    number,
    created_at: createdAt,
    merged_at: mergedAt,
    merge_commit_sha: `sha-${number}`,
    labels: labels.map((name) => ({ name })),
  };
}

/**
 * GitHub as it answers right after a merge: the pulls API is current, the search index lags.
 *
 * @param {ReturnType<typeof pull>[]} pulls - In the order the pulls API lists them.
 * @param {ReturnType<typeof pull>[]} indexed
 * @param {number} [pageSize]
 */
function createOctokit(pulls, indexed, pageSize = pulls.length) {
  return /** @type {import('@octokit/rest').Octokit} */ (
    /** @type {unknown} */ ({
      log: {},
      paginate: {
        async *iterator() {
          for (let start = 0; start < pulls.length; start += pageSize) {
            yield { data: pulls.slice(start, start + pageSize) };
          }
        },
      },
      search: {
        issuesAndPullRequests: async () => ({
          data: { items: indexed.filter((item) => item.merged_at).slice(0, 1) },
        }),
      },
      pulls: {
        list: async () => ({ data: pulls.slice(0, pageSize) }),
        get: async (/** @type {{ pull_number: number }} */ { pull_number: number }) => ({
          data: pulls.find((item) => item.number === number),
        }),
      },
    })
  );
}

describe('findReleasePull', () => {
  it('finds a release pull request merged before the search index has it', async () => {
    const previous = pull(5906, '2026-10-07T00:00:00Z', '2026-10-09T00:00:00Z');
    const latest = pull(6576, '2026-12-15T00:00:00Z', '2026-12-18T12:42:08Z');
    const octokit = createOctokit([latest, previous], [{ ...latest, merged_at: null }, previous]);

    const found = await findReleasePull(octokit, REPOSITORY);

    expect(found?.number).toBe(6576);
  });

  it('picks the last merged release pull request, not the last created one', async () => {
    const mergedLast = pull(1, '2026-01-01T00:00:00Z', '2026-03-01T00:00:00Z');
    const createdLast = pull(2, '2026-02-01T00:00:00Z', '2026-02-15T00:00:00Z');
    const octokit = createOctokit([mergedLast, createdLast], [createdLast, mergedLast]);

    const found = await findReleasePull(octokit, REPOSITORY);

    expect(found?.number).toBe(1);
  });

  it('finds a release pull request past the first page', async () => {
    const release = pull(1, '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z');

    const others = [2, 3, 4].map((number) =>
      pull(number, '2026-02-01T00:00:00Z', '2026-02-02T00:00:00Z', ['bug']),
    );

    const octokit = createOctokit([...others, release], [release], 2);

    const found = await findReleasePull(octokit, REPOSITORY);

    expect(found?.number).toBe(1);
  });
});
