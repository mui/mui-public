import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ESLint } from 'eslint';
import { describe, it, expect } from 'vitest';
import { makeTempFiles } from '../utils/testUtils.mjs';
import { createBaseConfig } from './index.mjs';

/**
 * Lints `code` in a package of a temporary monorepo, and returns the messages about TODO comments.
 * @param {string} code
 * @param {object} [options]
 * @param {boolean} [options.todoConditions]
 * @param {boolean} [options.fix]
 */
async function lintTodos(code, { todoConditions, fix = false } = {}) {
  const cwd = await makeTempFiles({
    '.browserslistrc': '[stable]\nchrome 120\n',
    'package.json': JSON.stringify({ version: '20.0.0' }),
    'packages/lib/package.json': JSON.stringify({
      name: 'lib',
      version: '9.1.0',
      engines: { node: '>=24.0.0' },
      dependencies: { next: '^16.0.0' },
      peerDependencies: { react: '^20.0.0' },
    }),
    'packages/lib/index.mjs': code,
  });
  const eslint = new ESLint({
    cwd,
    fix,
    overrideConfigFile: true,
    overrideConfig: createBaseConfig({ baseDirectory: cwd, markdown: false, todoConditions }),
  });
  const filePath = path.join(cwd, 'packages/lib/index.mjs');
  const results = await eslint.lintFiles([filePath]);
  await ESLint.outputFixes(results);
  return {
    code: await fs.readFile(filePath, 'utf8'),
    reports: results[0].messages
      .filter(({ ruleId }) => /todo/.test(ruleId ?? ''))
      .map(({ line, ruleId, severity }) => ({ line, ruleId, severity })),
  };
}

const EXPIRED = { ruleId: 'unicorn/expiring-todo-comments', severity: 2 };
const FORMAT = { ruleId: 'mui/todo-condition', severity: 2 };

describe('createBaseConfig todoConditions', () => {
  it('ignores TODO comments by default', async () => {
    const { reports } = await lintTodos('// TODO: clean this up\n// TODO [next@>=16]: clean up\n');
    expect(reports).toEqual([]);
  });

  it('reports every kind of condition that is met, against the nearest package.json', async () => {
    const { reports } = await lintTodos(
      `// TODO [engine:node@>=24]: use it
// TODO [peer:react@>=20]: use it
// TODO [next@>=16]: use it
// HACK [+next]: use it
// FIXME [-foo]: use it
// XXX @alice [>=9]: use it
// TODO [acme/lib#17, next@>=16]: use it
`,
      { todoConditions: true },
    );
    expect(reports).toEqual([1, 2, 3, 4, 5, 6, 7].map((line) => ({ line, ...EXPIRED })));
  });

  it('accepts conditions that are not met or that lint does not check', async () => {
    const { reports } = await lintTodos(
      `// TODO [engine:node@>=26]: use it
// TODO [peer:react@>=21]: use it
// TODO [next@>=17]: use it
// TODO [+foo]: use it
// TODO [-next]: use it
// TODO [>=10]: use it
// TODO [2020-01-01]: use it
// TODO [acme/lib#17 & #18]: use it
// TODO [when: the docs, demos and tests are migrated]: use it
// This hack is the todo: of somebody else [next].
`,
      { todoConditions: true },
    );
    expect(reports).toEqual([]);
  });

  it('reports TODO comments without a condition', async () => {
    const { reports } = await lintTodos('// TODO: clean this up\n', { todoConditions: true });
    expect(reports).toEqual([{ line: 1, ...FORMAT }]);
  });

  it('reports a version that was reached once the fixer has made it a condition', async () => {
    const { code, reports } = await lintTodos('// TODO v9: remove this\n', {
      todoConditions: true,
      fix: true,
    });
    expect(code).toBe('// TODO [>=9]: remove this\n');
    expect(reports).toEqual([{ line: 1, ...EXPIRED }]);
  });
});
