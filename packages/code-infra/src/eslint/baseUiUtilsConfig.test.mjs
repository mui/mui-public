import * as path from 'node:path';
import { Linter } from 'eslint';
import { describe, expect, it } from 'vitest';
import { makeTempFiles } from '../utils/testUtils.mjs';
import { createBaseConfig } from './index.mjs';

/**
 * @param {string} code
 * @param {{ baseUiUtils?: boolean, file?: string }} [options]
 */
async function lint(code, options = {}) {
  const { baseUiUtils, file = 'packages/react/src/component.ts' } = {
    baseUiUtils: true,
    ...options,
  };
  const cwd = await makeTempFiles({
    '.browserslistrc': '[stable]\nchrome 120\n',
    'package.json': JSON.stringify({ name: 'base-ui-lint-fixture', type: 'module' }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: { allowJs: true, strict: true, lib: ['es2022', 'dom'], types: [] },
      include: ['packages/**/*', 'docs/**/*'],
    }),
    [file]: code.trim(),
  });
  const linter = new Linter({ cwd });
  return linter
    .verify(code.trim(), createBaseConfig({ baseDirectory: cwd, markdown: false, baseUiUtils }), {
      filename: path.join(cwd, file),
    })
    .filter(({ ruleId }) => !ruleId || /^(mui\/|no-restricted-)/.test(ruleId))
    .map(({ ruleId, line, message }) => [ruleId, line, message]);
}

describe('Base UI utility preset', () => {
  it('allows qualified SSR checks and reports global native contains calls once', async () => {
    expect(
      await lint(`
      export const available = typeof globalThis.window !== 'undefined';
      export const contains = document.contains(null);
      export const qualified = globalThis.document?.contains(null);
      export const fromWindow = window.document.contains(null);
    `),
    ).toEqual([
      ['mui/no-native-node-contains', 2, expect.stringContaining('contains(parent, child)')],
      ['mui/no-native-node-contains', 3, expect.stringContaining('contains(parent, child)')],
      ['mui/no-native-node-contains', 4, expect.stringContaining('contains(parent, child)')],
    ]);
  });

  it('preserves the shared restrictions and allows targeted source exemptions', async () => {
    expect(
      await lint(`
        // eslint-disable-next-line mui/no-global-realm-access -- The inline script runs before owner utilities are available.
        export const title = document.title;
        // eslint-disable-next-line mui/no-native-active-element -- The utility reads focus one root at a time.
        export const nativeActiveElement = document.activeElement;
        // eslint-disable-next-line mui/no-global-timers -- The shared scheduler outlives individual components.
        export const schedule = () => setTimeout(() => {}, 0);
        export const number = isNaN(0);
        export const error = Error('oops');
      `),
    ).toEqual([
      ['no-restricted-globals', 7, expect.stringContaining('isNaN')],
      ['no-restricted-syntax', 8, expect.stringContaining('new Error')],
    ]);
  });

  it('applies typed rules to JavaScript prehydration scripts and accepts a targeted exemption', async () => {
    expect(
      await lint(
        `
          export function read() {
            // eslint-disable-next-line mui/no-global-realm-access -- The inline script runs before owner utilities are available.
            const script = document.currentScript;
            return script?.closest('div');
          }
        `,
        { file: 'packages/react/src/tabs/indicator/prehydrationScript.template.js' },
      ),
    ).toEqual([
      ['mui/no-native-element-closest', 4, expect.stringContaining('closest(node, selector)')],
    ]);
  });

  it('keeps the shared window timer restriction when Base UI utility rules are disabled', async () => {
    expect(
      await lint('export const schedule = () => window.setTimeout(() => {}, 0);', {
        baseUiUtils: false,
      }),
    ).toEqual([['no-restricted-syntax', 1, 'Use global setTimeout instead of window.setTimeout.']]);
  });

  it.each([
    { baseUiUtils: false },
    { baseUiUtils: undefined },
    { file: 'packages/react/src/component.test.ts' },
    { file: 'packages/react/src/component.spec.ts' },
    { file: 'packages/react/test/describeConformance.ts' },
    { file: 'packages/utils/src/testUtils.ts' },
    { file: 'packages/react/src/slider/utils/test-utils.ts' },
    { file: 'packages/react/src/__tests__/helpers.ts' },
    { file: 'docs/src/demo.ts' },
  ])('keeps the source preset disabled for %j', async (options) => {
    expect(await lint('export const value = [document.title, isNaN(0)];', options)).toEqual([
      ['no-restricted-globals', 1, expect.stringContaining('isNaN')],
    ]);
  });
});
