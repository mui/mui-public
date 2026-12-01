import { describe, expect, it } from 'vitest';
import { fetchDummyRelease } from './__fixtures__/fetchDummyRelease';
import type { PullFixture } from './__fixtures__/github';
import { createGitHub } from './__fixtures__/github';

async function fetchNumbers(pulls: PullFixture[]) {
  const github = createGitHub({
    commits: pulls.map((pull) => ({ message: `Change (#${pull.number})`, pulls: [pull] })),
  });

  const { changes, reverted } = await fetchDummyRelease(github);
  const numbers = (list: typeof changes) => list.map((change) => change.pullRequest?.number);

  return { changes: numbers(changes), reverted: numbers(reverted) };
}

describe('reverted changes', () => {
  it('are a change and its revert in the same release', async () => {
    // mui/base-ui#5910 reverted #5586 before v1.9.0.
    expect(
      await fetchNumbers([
        { number: 5586 },
        { number: 5600, body: 'Unrelated' },
        { number: 5910, body: 'Reverts #5586.\n\nRemoves the `highlightItem()` action.' },
      ]),
    ).toEqual({ changes: [5600], reverted: [5586, 5910] });
  });

  it('leave out a revert that was reverted', async () => {
    expect(
      await fetchNumbers([
        { number: 1 },
        { number: 2, body: 'Reverts #1' },
        { number: 3, body: 'Reverts #2' },
      ]),
    ).toEqual({ changes: [1], reverted: [2, 3] });
  });

  it('leave out the revert of a change of an earlier release', async () => {
    expect(await fetchNumbers([{ number: 2, body: 'Reverts #1' }])).toEqual({
      changes: [2],
      reverted: [],
    });
  });

  it('leave out changes that only mention another one', async () => {
    expect(
      await fetchNumbers([
        { number: 1 },
        { number: 2, body: 'Follow-up to #1.\n\nReverts #1 partially.' },
      ]),
    ).toEqual({ changes: [1, 2], reverted: [] });
  });

  it.each(['Reverts mui/test#1', 'Reverts https://github.com/mui/test/pull/1.'])(
    'read a reference to the same repository: %s',
    async (body) => {
      expect(await fetchNumbers([{ number: 1 }, { number: 2, body }])).toEqual({
        changes: [],
        reverted: [1, 2],
      });
    },
  );

  it('leave out a revert in another repository', async () => {
    expect(await fetchNumbers([{ number: 1 }, { number: 2, body: 'Reverts mui/other#1' }])).toEqual(
      { changes: [1, 2], reverted: [] },
    );
  });
});
