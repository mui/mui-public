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
      ['opt-in', 'minify-error', ['MUI: marked']],
      ['opt-out', 'minify-error-disabled', ['MUI: unmarked', 'MUI: near disable']],
    ]),
  )('honors minification markers in %s mode', async (detection, marker, expected) => {
    const files = await writeFiles({
      'errors.js': `
        throw /* ${marker} */ new Error('MUI: marked');
        throw new Error('MUI: unmarked');
        throw /* minify-error-disabled-extra */ new Error('MUI: near disable');
      `,
    });
    const errors = new Set();

    await extractErrorCodesForFiles(files, errors, detection);

    expect([...errors]).toEqual(expected);
  });

  it.each(
    /** @type {const} */ ([
      ['opt-in', 'minify-error-disabled', 'opt-out'],
      ['opt-out', 'minify-error', 'opt-in'],
    ]),
  )('rejects the opposite marker in %s mode', async (detection, marker, supportedMode) => {
    const files = await writeFiles({
      'errors.js': `throw /* ${marker} */ new Error('MUI: wrong marker');`,
    });
    await expect(extractErrorCodesForFiles(files, new Set(), detection)).rejects.toThrow(
      `"${marker}" is only supported in "${supportedMode}" mode.`,
    );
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
