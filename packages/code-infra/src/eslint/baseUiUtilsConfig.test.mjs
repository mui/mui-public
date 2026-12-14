import * as path from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { makeTempFiles } from '../utils/testUtils.mjs';
import { createBaseConfig } from './index.mjs';

/**
 * @param {string} code
 * @param {{ baseUiUtils?: boolean, file?: string, lib?: string[], fix?: boolean }} [options]
 */
async function lintResult(code, options = {}) {
  const {
    baseUiUtils,
    file = 'packages/react/src/component.ts',
    lib = ['es2022', 'dom'],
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
    'packages/react/src/scheduler.ts':
      'export function setTimeout(callback: () => void) { callback(); }',
    [file]: code.trim(),
  });
  const eslint = new ESLint({
    cwd,
    fix: options.fix ? ({ ruleId }) => ruleId === 'mui/no-react-use-layout-effect' : false,
    overrideConfigFile: true,
    overrideConfig: createBaseConfig({ baseDirectory: cwd, markdown: false, baseUiUtils }),
  });
  const [result] = await eslint.lintFiles([path.join(cwd, file)]);
  return result;
}

/**
 * @param {string} code
 * @param {Parameters<typeof lintResult>[1]} [options]
 */
async function lint(code, options) {
  const result = await lintResult(code, options);
  return result.messages
    .filter(({ ruleId }) => !ruleId || /^(mui\/|no-restricted-)/.test(ruleId))
    .map(({ ruleId, line, message }) => [ruleId, line, message]);
}

describe('Base UI utility restrictions', () => {
  it('reports global realm access and allows SSR checks and local owners', async () => {
    expect(
      await lint(`
        export const title = document.title;
        export const width = window.innerWidth;
        export const body = globalThis.document.body;
        export const isBrowser = typeof window !== 'undefined';
        export function readWindow(window: Window) { return window.setTimeout(() => {}, 0); }
        export function readDocument(document: Document) { return document.title; }
        export function readGlobal(globalThis: { window: Window }) { return globalThis.window.innerWidth; }
      `),
    ).toEqual([
      ['mui/no-global-realm-access', 1, expect.stringContaining('ownerDocument(node)')],
      ['mui/no-global-realm-access', 2, expect.stringContaining('ownerWindow(node)')],
      ['mui/no-global-realm-access', 3, expect.stringContaining('ownerDocument(node)')],
    ]);
  });

  it('reports global DOM constructors and allows local and owner-realm constructors', async () => {
    expect(
      await lint(`
        export const check = (value: unknown) => [
          value instanceof Node,
          value instanceof Element,
          value instanceof Document,
          value instanceof Window,
          value instanceof ShadowRoot,
          value instanceof HTMLButtonElement,
          value instanceof globalThis.SVGElement,
          value instanceof window.HTMLElement,
          value instanceof SVGSVGElement,
        ];
        export const local = (value: unknown, Node: typeof globalThis.Node) => value instanceof Node;
        export const owner = (value: unknown, realm: typeof window) => value instanceof realm.Node;
      `),
    ).toEqual([
      ['mui/no-global-dom-instanceof', 2, expect.stringContaining('isNode')],
      ['mui/no-global-dom-instanceof', 3, expect.stringContaining('isElement')],
      ['mui/no-global-dom-instanceof', 4, expect.stringContaining('isNode')],
      ['mui/no-global-dom-instanceof', 5, expect.stringContaining('ownerWindow')],
      ['mui/no-global-dom-instanceof', 6, expect.stringContaining('isShadowRoot')],
      ['mui/no-global-dom-instanceof', 7, expect.stringContaining('isHTMLElement')],
      ['mui/no-global-dom-instanceof', 8, expect.stringContaining('SVG namespace check')],
      ['mui/no-global-dom-instanceof', 9, expect.stringContaining('isHTMLElement')],
      ['mui/no-global-dom-instanceof', 10, expect.stringContaining('SVG namespace and tag check')],
    ]);
  });

  it('allows application globals whose declarations only resemble DOM APIs', async () => {
    expect(
      await lint(
        `
          declare global {
            var document: { activeElement: string, title: string };
            var window: { innerWidth: number };
            var HTMLWidgetElement: new () => object;
          }
          export const title = document.title;
          export const width = window.innerWidth;
          export const widget = (value: unknown) => value instanceof globalThis.HTMLWidgetElement;
        `,
        { lib: ['es2022'] },
      ),
    ).toEqual([]);
  });

  it('reports inherited native closest and allows custom methods', async () => {
    expect(
      await lint(`
        export const native = (node?: HTMLButtonElement) => node?.closest('form');
        export const custom = (node: { closest(selector: string): string }) => node.closest('form');
      `),
    ).toEqual([
      ['mui/no-native-element-closest', 1, expect.stringContaining('closest(node, selector)')],
    ]);
  });

  it('reports native contains on node types and allows token lists and custom methods', async () => {
    expect(
      await lint(`
        export function check(doc: Document, text: Text | undefined, node: Element) {
          const classes = node.classList;
          return [
            doc.contains(text ?? null),
            text?.['contains'](node),
            node.classList.contains('open'),
            classes.contains('open'),
          ];
        }
        export const custom = (node: { contains(value: string): boolean }) => node.contains('open');
      `),
    ).toEqual([
      ['mui/no-native-node-contains', 4, expect.stringContaining('contains(parent, child)')],
      ['mui/no-native-node-contains', 5, expect.stringContaining('contains(parent, child)')],
    ]);
  });

  it('reports native activeElement and allows custom properties', async () => {
    expect(
      await lint(`
        export const read = (root?: Document | ShadowRoot) => root?.['activeElement'];
        export const focused = document.activeElement;
        export const framed = window.document.activeElement;
        export const global = globalThis.document?.activeElement;
        export const custom = (state: { activeElement: string }) => state.activeElement;
      `),
    ).toEqual([
      ['mui/no-native-active-element', 1, expect.stringContaining('activeElement(doc)')],
      ['mui/no-native-active-element', 2, expect.stringContaining('activeElement(doc)')],
      ['mui/no-native-active-element', 3, expect.stringContaining('activeElement(doc)')],
      ['mui/no-native-active-element', 4, expect.stringContaining('activeElement(doc)')],
    ]);
  });

  it('reports global timers once and allows imported and realm-specific timers', async () => {
    expect(
      await lint(`
        import { setTimeout } from './scheduler';
        export function schedule(callback: () => void, realm: Window) {
          globalThis.setTimeout(callback, 0);
          window.setTimeout(callback, 0);
          requestAnimationFrame(callback);
          globalThis['requestAnimationFrame'](callback);
          window.requestAnimationFrame(callback);
          globalThis.window.requestAnimationFrame(callback);
          global.setTimeout(callback, 0);
          setTimeout(callback);
          realm.setTimeout(callback, 0);
          realm.requestAnimationFrame(callback);
        }
        export const local = (globalThis: Window) => globalThis.setTimeout(() => {}, 0);
      `),
    ).toEqual([
      ['mui/no-global-timers', 3, expect.stringContaining('@base-ui/utils/useTimeout')],
      ['mui/no-global-timers', 4, expect.stringContaining('@base-ui/utils/useTimeout')],
      ['mui/no-global-timers', 5, expect.stringContaining('@base-ui/utils/useAnimationFrame')],
      ['mui/no-global-timers', 6, expect.stringContaining('@base-ui/utils/useAnimationFrame')],
      ['mui/no-global-timers', 7, expect.stringContaining('@base-ui/utils/useAnimationFrame')],
      ['mui/no-global-timers', 8, expect.stringContaining('@base-ui/utils/useAnimationFrame')],
      ['mui/no-global-timers', 9, expect.stringContaining('@base-ui/utils/useTimeout')],
    ]);
    expect(await lint('export const schedule = () => setTimeout(() => {}, 0);')).toEqual([
      ['mui/no-global-timers', 1, expect.stringContaining('@base-ui/utils/useTimeout')],
    ]);
  });

  it('allows application globals that share names with browser timers', async () => {
    expect(
      await lint(
        `
          declare global {
            var window: { setTimeout(callback: () => void): void };
            function requestAnimationFrame(callback: () => void): void;
          }
          export function run(callback: () => void) {
            window.setTimeout(callback);
            requestAnimationFrame(callback);
            globalThis.requestAnimationFrame(callback);
          }
        `,
        { lib: ['es2022'] },
      ),
    ).toEqual([]);
  });

  it('reports React layout effects and allows a local object with the same API', async () => {
    expect(
      await lint(`
        import * as React from 'react';
        import * as ReactAlias from 'react';
        export function useExample() {
          React.useLayoutEffect(() => {});
          ReactAlias.useLayoutEffect(() => {});
        }
        export function useLocal(React: { useLayoutEffect(): void }) { React.useLayoutEffect(); }
      `),
    ).toEqual([
      ['mui/no-react-use-layout-effect', 4, expect.stringContaining('useIsoLayoutEffect')],
      ['mui/no-react-use-layout-effect', 5, expect.stringContaining('useIsoLayoutEffect')],
    ]);
  });

  it('fixes direct layout effect calls and adds one import after the React import', async () => {
    const code = [
      "'use client';",
      "import * as React from 'react'; // Keep this comment with React.",
      'export function useExample() {',
      '  React.useRef(null);',
      '  React.useLayoutEffect(() => {});',
      "  React['useLayoutEffect'](() => {});",
      '}',
    ].join('\n');
    const expected = [
      "'use client';",
      "import * as React from 'react'; // Keep this comment with React.",
      "import { useIsoLayoutEffect } from '@base-ui/utils/useIsoLayoutEffect';",
      'export function useExample() {',
      '  React.useRef(null);',
      '  useIsoLayoutEffect(() => {});',
      '  useIsoLayoutEffect(() => {});',
      '}',
    ].join('\n');
    const result = await lintResult(code, { fix: true });
    expect(result.output).toBe(expected);
    expect(
      result.messages.filter(({ ruleId }) => ruleId === 'mui/no-react-use-layout-effect'),
    ).toEqual([]);
    expect((await lintResult(expected, { fix: true })).output).toBeUndefined();
  });

  it('reuses a visible utility import and skips calls where the alias is shadowed', async () => {
    const code = [
      "import * as React from 'react';",
      "import { useIsoLayoutEffect as useIsoEffect } from '@base-ui/utils/useIsoLayoutEffect';",
      'export function useExample() {',
      '  React.useLayoutEffect(() => {});',
      '}',
      'export function useOther(useIsoEffect: () => void, useIsoLayoutEffect: () => void) {',
      '  useIsoEffect();',
      '  useIsoLayoutEffect();',
      '  React.useRef(null);',
      '  React.useLayoutEffect(() => {});',
      '}',
    ].join('\n');
    const result = await lintResult(code, { fix: true });
    expect(result.output).toBe(code.replace('React.useLayoutEffect', 'useIsoEffect'));
    expect(
      result.messages
        .filter(({ ruleId }) => ruleId === 'mui/no-react-use-layout-effect')
        .map(({ line }) => line),
    ).toEqual([10]);
  });

  it('keeps optional calls, property reads and the last React reference intact', async () => {
    const code = [
      "import * as React from 'react';",
      "import * as OtherReact from 'react';",
      'export const effect = React.useLayoutEffect;',
      'export function useExample() {',
      '  React.useLayoutEffect?.(() => {});',
      '  OtherReact.useLayoutEffect(() => {});',
      '}',
    ].join('\n');
    const result = await lintResult(code, { fix: true });
    expect(result.output).toBeUndefined();
    expect(
      result.messages
        .filter(({ ruleId }) => ruleId === 'mui/no-react-use-layout-effect')
        .map(({ line }) => line),
    ).toEqual([3, 5, 6]);
  });

  it('reports global realm values in aliases, destructuring and default arguments', async () => {
    expect(
      await lint(`
      export const doc = document;
      export const { body } = document;
      export const install = (root = window) => root.addEventListener('click', () => {});
      export const qualified = globalThis.window;
      export const local = (window: Window, document: Document) => [window, document];
      export const available = typeof window !== 'undefined';
    `),
    ).toEqual([
      ['mui/no-global-realm-access', 1, expect.stringContaining('ownerDocument')],
      ['mui/no-global-realm-access', 2, expect.stringContaining('ownerDocument')],
      ['mui/no-global-realm-access', 3, expect.stringContaining('ownerWindow')],
      ['mui/no-global-realm-access', 4, expect.stringContaining('ownerWindow')],
    ]);
  });

  it('reports destructured native focus properties and allows custom objects', async () => {
    expect(
      await lint(`
      export function read(doc: Document, root: ShadowRoot, custom: { activeElement: string }) {
        const { activeElement } = doc;
        const { ['activeElement']: focused } = root;
        let assigned;
        ({ activeElement: assigned } = root);
        const { activeElement: label } = custom;
        return [activeElement, focused, assigned, label];
      }
    `),
    ).toEqual([
      ['mui/no-native-active-element', 2, expect.stringContaining('activeElement(doc)')],
      ['mui/no-native-active-element', 3, expect.stringContaining('activeElement(doc)')],
      ['mui/no-native-active-element', 5, expect.stringContaining('activeElement(doc)')],
    ]);
  });

  it('reports destructured React layout effects and allows local objects', async () => {
    expect(
      await lint(`
      import * as React from 'react';
      export const { useLayoutEffect: useEffect } = React;
      export function local(React: { useLayoutEffect(): void }) {
        const { useLayoutEffect } = React;
        return useLayoutEffect;
      }
    `),
    ).toEqual([
      ['mui/no-react-use-layout-effect', 2, expect.stringContaining('useIsoLayoutEffect')],
    ]);
  });

  it('reports global Text and DocumentFragment checks and allows owner-window constructors', async () => {
    expect(
      await lint(`
      export const check = (value: unknown, realm: typeof window) => [
        value instanceof Text,
        value instanceof DocumentFragment,
        value instanceof window.Text,
        value instanceof realm.Text,
        value instanceof realm.DocumentFragment,
      ];
    `),
    ).toEqual([
      ['mui/no-global-dom-instanceof', 2, expect.stringContaining('isNode(value)')],
      ['mui/no-global-dom-instanceof', 3, expect.stringContaining('isNode(value)')],
      ['mui/no-global-dom-instanceof', 4, expect.stringContaining('isNode(value)')],
    ]);
  });

  it('allows erased timer queries and reports runtime references', async () => {
    expect(
      await lint(`
      export type Callback = typeof setTimeout;
      export type Animation = typeof globalThis.requestAnimationFrame;
      export type BrowserTimeout = typeof window.setTimeout;
      export const schedule = setTimeout;
      export const animate = globalThis.requestAnimationFrame;
    `),
    ).toEqual([
      ['mui/no-global-timers', 4, expect.stringContaining('useTimeout')],
      ['mui/no-global-timers', 5, expect.stringContaining('useAnimationFrame')],
    ]);
  });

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
