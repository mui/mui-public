import * as path from 'node:path';
import { expect, it } from 'vitest';
import { resolveErrorCodes } from './babel.mjs';
import { makeTempFiles } from './testUtils.mjs';

/** @param {unknown} settings */
function workspace(settings) {
  return makeTempFiles({
    'package.json': JSON.stringify({ 'code-infra': { build: { 'error-codes': settings } } }),
  });
}

it('uses documented error-code settings alongside extra fields', async () => {
  const root = await workspace({ path: 'codes.json', extra: true });
  expect(await resolveErrorCodes(root, root, undefined, 'opt-in')).toEqual({
    errorCodesPath: path.join(root, 'codes.json'),
    detection: 'opt-in',
  });
});

it('leaves minification disabled for empty workspace settings', async () => {
  const root = await workspace({});
  expect(await resolveErrorCodes(root, root, undefined, undefined)).toBeUndefined();
});

it('rejects a workspace error-code setting that is not an object', async () => {
  const root = await workspace('codes.json');
  await expect(resolveErrorCodes(root, root, undefined, undefined)).rejects.toThrow(
    /code-infra\.build\.error-codes.*object/,
  );
});
