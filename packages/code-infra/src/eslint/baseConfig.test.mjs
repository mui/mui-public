import * as path from 'node:path';
import { ESLint } from 'eslint';
import { describe, it, expect } from 'vitest';
import { makeTempFiles } from '../utils/testUtils.mjs';
import { createBaseConfig } from './index.mjs';

const REPORTED = `// TODO [next@>=16]: met
// FIXME [next@>=16, acme/lib#17]: met through the version
// XXX [next@>=16]: met
`;

const ACCEPTED = `// TODO [next@>=17]: not met
// TODO: no condition
// FIXME: no condition
// TODO v9: no condition that lint knows
// TODO [acme/lib#17]: a person checks it
// TODO [https://github.com/acme/lib/issues/17]: a person checks it
// TODO [https://github.com/acme/lib/pull/18#issuecomment-1]: a person checks it
// TODO [https://bugs.webkit.org/show_bug.cgi?id=17]: a person checks it
// TODO [https://example.com/a,b@c]: a person checks it
// TODO [when: all index files are migrated]: a person checks it
// Mentions a TODO after other text
// Re-export the component like \`export { XXX } from './XXX';\`.
`;

/**
 * Lints a file in a package that depends on Next.js 16, and returns the reports about TODOs.
 * @param {Parameters<typeof createBaseConfig>[0]} [options]
 * @param {string} [fileName]
 * @param {string} [code]
 */
async function lintTodos(options, fileName = 'index.mjs', code = REPORTED + ACCEPTED) {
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
    expect(await lintTodos({ todoConditions: true })).toEqual(
      [1, 2, 3].map((line) => ({
        line,
        ruleId: 'unicorn/expiring-todo-comments',
        severity: 2,
      })),
    );
  });

  it('accepts TODO comments without a condition, or whose condition is not met or checked by a person', async () => {
    expect(await lintTodos({ todoConditions: true }, 'index.mjs', ACCEPTED)).toEqual([]);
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
