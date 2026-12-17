import * as path from 'node:path';
import { ESLint } from 'eslint';
import { describe, it, expect } from 'vitest';
import { makeTempFiles } from '../utils/testUtils.mjs';
import { createBaseConfig } from './index.mjs';

const CODE = `// TODO [next@>=16]: met
// TODO [next@>=17]: not met
// TODO [acme/lib#17]: not checked by lint
// TODO: no condition
`;

/**
 * Lints a file in a package that depends on Next.js 16, and returns the reports about TODOs.
 * @param {Parameters<typeof createBaseConfig>[0]} [options]
 * @param {string} [fileName]
 * @param {string} [code]
 */
async function lintTodos(options, fileName = 'index.mjs', code = CODE) {
  const cwd = await makeTempFiles({
    '.browserslistrc': '[stable]\nchrome 120\n',
    'package.json': JSON.stringify({ dependencies: { next: '^16.0.0' } }),
    [fileName]: code,
  });
  const eslint = new ESLint({
    cwd,
    overrideConfigFile: true,
    overrideConfig: createBaseConfig({ baseDirectory: cwd, ...options }),
  });
  const [result] = await eslint.lintFiles([path.join(cwd, fileName)]);
  return result.messages
    .filter(({ ruleId }) => ruleId?.includes('todo'))
    .map(({ line, ruleId, severity }) => ({ line, ruleId, severity }));
}

describe('createBaseConfig todoConditions', () => {
  it('ignores TODO comments by default', async () => {
    expect(await lintTodos()).toEqual([]);
  });

  it('reports only the TODO comments whose condition is met', async () => {
    expect(await lintTodos({ todoConditions: true })).toEqual([
      { line: 1, ruleId: 'unicorn/expiring-todo-comments', severity: 2 },
    ]);
  });

  it.each([
    ['index.tsx', '// TODO [next@>=16]: met\n'],
    ['tsconfig.json', '// TODO [next@>=16]: met\n{}\n'],
    ['data.jsonc', '// TODO [next@>=16]: met\n{}\n'],
    ['data.json5', '// TODO [next@>=16]: met\n{}\n'],
    ['page.mdx', '{/* TODO [next@>=16]: met */}\n'],
  ])('reports TODO comments in %s', async (fileName, code) => {
    expect(await lintTodos({ todoConditions: true }, fileName, code)).toEqual([
      { line: 1, ruleId: 'unicorn/expiring-todo-comments', severity: 2 },
    ]);
  });
});
