import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import yargs from 'yargs';

import { makeTempFiles } from '../utils/testUtils.mjs';
import cmdExtractErrorCodes from './cmdExtractErrorCodes.mjs';

/**
 * @param {string[]} flags
 * @returns {Promise<string>} The workspace directory.
 */
async function extract(flags) {
  const root = await makeTempFiles({
    'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
    'package.json': JSON.stringify({ name: 'root', private: true }),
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
    expect(await readCodes(root, 'docs/data/errors/error-codes.json')).toEqual({
      1: 'MUI: unmarked',
    });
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
