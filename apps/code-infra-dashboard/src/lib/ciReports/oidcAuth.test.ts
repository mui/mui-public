import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { verifyOidcToken } from './oidcAuth';

const ORG_ID = '8268f1d5-9e76-4077-bf49-2c2007b7d71f';
const { privateKey, publicKey } = await generateKeyPair('RS256');
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256' }] };

// The CircleCI JWKS endpoint is the only external.
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(jwks)),
  );
});
afterEach(() => vi.unstubAllGlobals());

function signToken(vcsOrigin: string, vcsRef: string) {
  return new SignJWT({
    'oidc.circleci.com/vcs-origin': vcsOrigin,
    'oidc.circleci.com/vcs-ref': vcsRef,
    'oidc.circleci.com/org-id': ORG_ID,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer(`https://oidc.circleci.com/org/${ORG_ID}`)
    .setExpirationTime('5m')
    .sign(privateKey);
}

it.each([
  ['github.com/mui/mui-x', 'refs/heads/master', { isTrusted: true, branch: 'master' }],
  // The post-deploy job checks out the PR head, which can be fork code.
  ['github.com/mui/mui-x', 'refs/heads/pull/42/head', { isTrusted: false, branch: null }],
  ['github.com/mui/mui-x', 'refs/heads/pull/42', { isTrusted: false, branch: null }],
  ['github.com/contributor/mui-x', 'refs/heads/pull/42', { isTrusted: false, branch: null }],
])('verifies a build from %s on %s', async (vcsOrigin, ref, expected) => {
  const result = await verifyOidcToken(await signToken(vcsOrigin, ref));
  expect(result).toMatchObject(expected);
});
