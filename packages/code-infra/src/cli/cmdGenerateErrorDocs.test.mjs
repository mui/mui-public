import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

import { makeTempDir } from '../utils/testUtils.mjs';

const run = promisify(execFile);
const CLI_PATH = fileURLToPath(new URL('../../bin/code-infra.mjs', import.meta.url));
const CLI_TIMEOUT = 30_000;

/**
 * @param {unknown} errorCodes
 */
async function generate(errorCodes) {
  const root = await makeTempDir();
  const errorCodesPath = path.join(root, 'docs/data/error-codes.json');
  await fs.mkdir(path.dirname(errorCodesPath), { recursive: true });
  await fs.writeFile(errorCodesPath, JSON.stringify(errorCodes));
  const out = path.join(root, 'published-docs/errors.md');
  await run(
    process.execPath,
    [CLI_PATH, 'generate-error-docs', '--errorCodesPath', errorCodesPath, '--out', out],
    { cwd: root },
  );
  return fs.readFile(out, 'utf8');
}

describe('generate-error-docs', () => {
  it(
    'writes one section per code, in numeric order, with the message verbatim',
    async () => {
      const markdown = await generate({
        10: 'MUI: The `value` prop must be an array.',
        2: 'MUI: Unsupported `%s` color.\nWe support the following formats: #nnn, rgb().',
        1: 'Base UI: Use ```fenced``` code.',
      });

      expect(markdown).toBe(
        [
          '# Error codes',
          '',
          'Production builds replace error messages with an error code to keep bundles small.',
          'Each section below holds the full message for one code.',
          'A `%s` in a message stands for a value that is only known at runtime: the error URL passes these values as `args[]` parameters, in order.',
          '',
          '## 1',
          '',
          '````text',
          'Base UI: Use ```fenced``` code.',
          '````',
          '',
          '## 2',
          '',
          '```text',
          'MUI: Unsupported `%s` color.',
          'We support the following formats: #nnn, rgb().',
          '```',
          '',
          '## 10',
          '',
          '```text',
          'MUI: The `value` prop must be an array.',
          '```',
          '',
        ].join('\n'),
      );
    },
    CLI_TIMEOUT,
  );

  it(
    'rejects a map with a code that is not a positive integer',
    async () => {
      await expect(generate({ abc: 'MUI: Oops.' })).rejects.toThrow(
        'Invalid error code entry "abc"',
      );
    },
    CLI_TIMEOUT,
  );
});
