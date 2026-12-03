import { Octokit } from '@octokit/rest';
import { afterEach, expect, it, vi } from 'vitest';
import * as github from '@/lib/github';
import { findAssociatedPr } from './findAssociatedPr';
import type { OidcVerificationResult } from './oidcAuth';

afterEach(() => vi.restoreAllMocks());

it.each([
  ['mui/mui-x', true, 'refs/heads/pull/42/head'],
  ['contributor/mui-x', false, 'refs/pull/42/head'],
])('resolves a deployed preview checkout from %s', async (sourceRepo, isTrusted, ref) => {
  const claims: OidcVerificationResult = {
    provider: 'circleci',
    sourceRepo,
    isTrusted,
    ref,
    branch: null,
    rawClaims: {},
  };
  const fetchPr = vi
    .fn()
    .mockResolvedValue(
      Response.json({ number: 42, head: { repo: { full_name: 'contributor/mui-x' } } }),
    );
  vi.spyOn(github, 'getOctokit').mockReturnValue(new Octokit({ request: { fetch: fetchPr } }));
  const options = { targetRepo: 'mui/mui-x', includePreviewRef: true };
  expect((await findAssociatedPr(claims, options))?.number).toBe(42);
  expect(fetchPr.mock.calls[0][0]).toBe('https://api.github.com/repos/mui/mui-x/pulls/42');
});

it('checks the head repository of a fork preview', async () => {
  const fetchPr = vi
    .fn()
    .mockResolvedValue(Response.json({ head: { repo: { full_name: 'another/mui-x' } } }));
  vi.spyOn(github, 'getOctokit').mockReturnValue(new Octokit({ request: { fetch: fetchPr } }));
  await expect(
    findAssociatedPr(
      {
        provider: 'circleci',
        sourceRepo: 'contributor/mui-x',
        isTrusted: false,
        ref: 'refs/heads/pull/42/head',
        branch: null,
        rawClaims: {},
      },
      { targetRepo: 'mui/mui-x', includePreviewRef: true },
    ),
  ).rejects.toThrow('does not match');
});
