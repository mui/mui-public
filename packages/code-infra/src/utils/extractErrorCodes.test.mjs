import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

import { extractErrorCodesForFiles } from './extractErrorCodes.mjs';
import { makeTempDir } from './testUtils.mjs';

/**
 * @param {Record<string, string>} files
 */
async function writeFiles(files) {
  const dir = await makeTempDir();
  const paths = await Promise.all(
    Object.entries(files).map(async ([name, contents]) => {
      const filePath = path.join(dir, name);
      await fs.writeFile(filePath, contents, 'utf8');
      return filePath;
    }),
  );
  return paths;
}

describe('extractErrorCodesForFiles', () => {
  it.each(
    /** @type {const} */ ([
      ['opt-in', ['MUI: enabled']],
      ['opt-out', ['MUI: enabled', 'MUI: unmarked', 'MUI: near disable']],
    ]),
  )('honors minification markers in %s mode', async (detection, expected) => {
    const files = await writeFiles({
      'errors.js': `
        throw /* minify-error */ new Error('MUI: enabled');
        throw /* minify-error-disabled */ new Error('MUI: disabled');
        throw new Error('MUI: unmarked');
        throw /* minify-error-disabled-extra */ new Error('MUI: near disable');
      `,
    });
    const errors = new Set();

    await extractErrorCodesForFiles(files, errors, detection);

    expect([...errors]).toEqual(expected);
  });

  it('collects messages from .ts, .tsx and .js files', async () => {
    const files = await writeFiles({
      'Button.tsx': `export const Button = () => { throw new Error('MUI: tsx'); return <div />; };`,
      'helper.js': `export const helper = () => { throw new Error('MUI: js'); return <div />; };`,
      'traverse.ts': `export const traverse = <T = unknown>(value: T) => { throw new Error('MUI: ts'); };`,
    });
    const errors = new Set();

    await extractErrorCodesForFiles(files, errors, 'opt-out');

    expect(Array.from(errors).sort()).toEqual(['MUI: js', 'MUI: ts', 'MUI: tsx']);
  });
});
