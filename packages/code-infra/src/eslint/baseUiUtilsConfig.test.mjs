import { mkdir, symlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as path from 'node:path';
import { Linter } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { makeTempFiles } from '../utils/testUtils.mjs';
import { createBaseConfig } from './index.mjs';

/**
 * @param {string} code
 * @param {{ baseUiUtils?: boolean, file?: string, baseUiUtilsProject?: string, lib?: string[] }} [options]
 */
async function lint(code, options = {}) {
  const {
    baseUiUtils,
    baseUiUtilsProject,
    lib = ['es2022', 'dom'],
    file = 'packages/react/src/component.ts',
  } = {
    baseUiUtils: true,
    ...options,
  };
  const cwd = await makeTempFiles({
    '.browserslistrc': '[stable]\nchrome 120\n',
    'package.json': JSON.stringify({ name: 'base-ui-lint-fixture', type: 'module' }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: { allowJs: true, strict: true, lib, types: [] },
      include: ['packages/**/*', 'docs/**/*'],
    }),
    ...(baseUiUtilsProject && {
      'tsconfig.eslint.json': JSON.stringify({
        extends: './tsconfig.json',
        compilerOptions: { module: 'esnext', moduleResolution: 'bundler', noEmit: true },
        include: ['packages/**/*', 'dom-deprecations.d.ts'],
      }),
      'dom-deprecations.d.ts': "import '@mui/internal-code-infra/eslint/base-ui-dom-deprecations';",
    }),
    [file]: code.trim(),
  });
  if (baseUiUtilsProject) {
    const scope = path.join(cwd, 'node_modules/@mui');
    await mkdir(scope, { recursive: true });
    await symlink(
      fileURLToPath(new URL('../../', import.meta.url)),
      path.join(scope, 'internal-code-infra'),
      'junction',
    );
  }
  if (baseUiUtilsProject) {
    const configPath = path.join(cwd, baseUiUtilsProject);
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    const { fileNames, options: compilerOptions } = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      cwd,
    );
    const program = ts.createProgram(fileNames, compilerOptions);
    expect(
      ts
        .getPreEmitDiagnostics(program)
        .map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, '\n')),
    ).toEqual([]);
  }
  const linter = new Linter({ cwd });
  return linter
    .verify(
      code.trim(),
      createBaseConfig({ baseDirectory: cwd, markdown: false, baseUiUtils, baseUiUtilsProject }),
      {
        filename: path.join(cwd, file),
      },
    )
    .filter(
      ({ ruleId }) =>
        !ruleId || /^(mui\/|no-restricted-|@typescript-eslint\/no-deprecated$)/.test(ruleId),
    )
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
      export const fromSelf = self.document.contains(null);
      export const frame = globalThis.self.requestAnimationFrame(() => {});
    `),
    ).toEqual([
      ['mui/no-native-node-contains', 2, expect.stringContaining('contains(parent, child)')],
      ['mui/no-native-node-contains', 3, expect.stringContaining('contains(parent, child)')],
      ['mui/no-native-node-contains', 4, expect.stringContaining('contains(parent, child)')],
      ['mui/no-native-node-contains', 5, expect.stringContaining('contains(parent, child)')],
      ['mui/no-global-timers', 6, expect.stringContaining('useAnimationFrame')],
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

  it.each([undefined, './tsconfig.eslint.json'])(
    'reports DOM event targets with lint project %s',
    async (baseUiUtilsProject) => {
      expect(
        await lint(
          `
          export const read = (click: MouseEvent) => click.target;
          export const progress = (event: ProgressEvent<HTMLDivElement>) => event.target;
          export const intersection = (entry: IntersectionObserverEntry) => entry.target;
          `,
          { baseUiUtilsProject },
        ),
      ).toEqual([
        ['mui/no-event-target', 1, expect.stringContaining('getTarget(event)')],
        ['mui/no-event-target', 2, expect.stringContaining('getTarget(event)')],
      ]);
    },
  );

  it('allows worker globals and event targets', async () => {
    expect(
      await lint(
        `
        export const base = self.location.href;
        export const qualified = globalThis.self.location.href;
        export const target = (message: MessageEvent) => message.target;
      `,
        { lib: ['es2022', 'webworker'] },
      ),
    ).toEqual([]);
  });

  it('uses lint-only deprecations for shadow DOM APIs and preserves contextual exemptions', async () => {
    expect(
      await lint(
        `
        export function read(node: Element, doc: Document, owner: Window) {
          const { activeElement: focused } = doc;
          owner.setTimeout(() => {}, 0);
          const button = node.closest('button');
          const explicit = node.closest<HTMLButtonElement>('button');
          return [button satisfies HTMLButtonElement | null, explicit, document.contains(node), focused];
        }
        export const available = typeof globalThis.window !== 'undefined';
        export type Timer = typeof setTimeout;
      `,
        { baseUiUtils: undefined, baseUiUtilsProject: './tsconfig.eslint.json' },
      ),
    ).toEqual([
      [
        '@typescript-eslint/no-deprecated',
        2,
        '`activeElement` is deprecated. Use activeElement(doc) from `@base-ui/utils/shadowDom`.',
      ],
      [
        '@typescript-eslint/no-deprecated',
        4,
        '`closest` is deprecated. Use closest(node, selector) from `@base-ui/utils/shadowDom`.',
      ],
      [
        '@typescript-eslint/no-deprecated',
        5,
        '`closest` is deprecated. Use closest(node, selector) from `@base-ui/utils/shadowDom`.',
      ],
      [
        '@typescript-eslint/no-deprecated',
        6,
        '`contains` is deprecated. Use contains(parent, child) from `@base-ui/utils/shadowDom`.',
      ],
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
    { baseUiUtils: false, baseUiUtilsProject: './tsconfig.eslint.json' },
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
