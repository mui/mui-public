import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import yargs from 'yargs';

import { makeTempFiles } from '../utils/testUtils.mjs';
import cmdExtractErrorCodes from './cmdExtractErrorCodes.mjs';

/**
 * @param {string[]} flags
 * @param {object} [rootManifest] Extra fields for the workspace package.json.
 * @returns {Promise<string>} The workspace directory.
 */
async function extract(flags, rootManifest) {
  const root = await makeTempFiles({
    'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
    'package.json': JSON.stringify({ name: 'root', private: true, ...rootManifest }),
    'packages/pkg/package.json': JSON.stringify({ name: '@acme/pkg', version: '1.0.0' }),
    'packages/pkg/src/index.js': "throw new Error('MUI: unmarked');",
  });
  const previousCwd = process.cwd();
  process.chdir(root);
  onTestFinished(() => process.chdir(previousCwd));

  await yargs(['extract-error-codes', ...flags])
    .command(cmdExtractErrorCodes)
    .exitProcess(false)
    .fail(false)
    .parseAsync();
  return root;
}

/**
 * @param {string} root
 * @param {string} file
 */
async function readCodes(root, file) {
  return JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
}

describe('extract-error-codes', () => {
  it('extracts unmarked errors by default', async () => {
    const root = await extract(['--path', 'codes.json']);
    expect(await readCodes(root, 'codes.json')).toEqual({ 1: 'MUI: unmarked' });
  });

  it('writes the default file when only detection is passed', async () => {
    const root = await extract(['--detection', 'opt-out']);
    expect(await readCodes(root, 'docs/data/error-codes.json')).toEqual({ 1: 'MUI: unmarked' });
  });

  it('refuses to run without a flag, even with code-infra settings in package.json', async () => {
    await expect(
      extract([], {
        'code-infra': { build: { 'error-codes': { path: 'codes.json', detection: 'opt-out' } } },
      }),
    ).rejects.toThrow('Pass --path or --detection.');
  });

  it('still accepts the deprecated --errorCodesPath', async () => {
    const root = await extract(['--errorCodesPath', 'old.json']);
    expect(await readCodes(root, 'old.json')).toEqual({ 1: 'MUI: unmarked' });
  });

  it('prefers --path over --errorCodesPath', async () => {
    const root = await extract(['--errorCodesPath', 'old.json', '--path', 'new.json']);
    expect(await readCodes(root, 'new.json')).toEqual({ 1: 'MUI: unmarked' });
    await expect(fs.access(path.join(root, 'old.json'))).rejects.toThrow('ENOENT');
  });
});
