import { Octokit } from '@octokit/rest';
import { afterEach, expect, it, vi } from 'vitest';
import * as github from '@/lib/github';
import { findAssociatedPr } from './findAssociatedPr';
import type { OidcVerificationResult } from './oidcAuth';

afterEach(() => vi.restoreAllMocks());

function untrustedBuild(sourceRepo: string, ref: string): OidcVerificationResult {
  return { provider: 'circleci', sourceRepo, isTrusted: false, ref, branch: null, rawClaims: {} };
}

function mockPullRequest(headRepo: string) {
  const fetchPr = vi
    .fn()
    .mockResolvedValue(Response.json({ number: 42, head: { repo: { full_name: headRepo } } }));
  vi.spyOn(github, 'getOctokit').mockReturnValue(new Octokit({ request: { fetch: fetchPr } }));
  return fetchPr;
}

it('reads the PR of the post-deploy job from its own repo, also with a fork head', async () => {
  const fetchPr = mockPullRequest('contributor/mui-x');
  const pr = await findAssociatedPr(untrustedBuild('mui/mui-x', 'refs/heads/pull/42/head'), {
    targetRepo: 'mui/material-ui',
    includePreviewRef: true,
  });
  expect(pr?.number).toBe(42);
  expect(fetchPr.mock.calls[0][0]).toBe('https://api.github.com/repos/mui/mui-x/pulls/42');
});

it('ignores the post-deploy checkout without includePreviewRef', async () => {
  mockPullRequest('contributor/mui-x');
  const build = untrustedBuild('mui/mui-x', 'refs/heads/pull/42/head');
  expect(await findAssociatedPr(build, { targetRepo: 'mui/mui-x' })).toBeNull();
});

it.each([
  ['a fork build', 'contributor/mui-x', { targetRepo: 'mui/mui-x', includePreviewRef: true }],
  ['an upload from a mui org pull request ref', 'mui/mui-x', { targetRepo: 'mui/mui-x' }],
])('checks the head repository of %s', async (name, sourceRepo, options) => {
  mockPullRequest('another/mui-x');
  const build = untrustedBuild(sourceRepo, 'refs/heads/pull/42');
  await expect(findAssociatedPr(build, options)).rejects.toThrow('does not match');
});
