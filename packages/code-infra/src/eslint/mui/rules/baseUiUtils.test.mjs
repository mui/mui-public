import { RuleTester } from '@typescript-eslint/rule-tester';
import parser from '@typescript-eslint/parser';
import globals from 'globals';
import muiPlugin from '../index.mjs';

const ruleTester = new RuleTester({
  languageOptions: {
    parser,
    globals: { ...globals.browser, ...globals.node, ...globals.es2020 },
    parserOptions: {
      tsconfigRootDir: import.meta.dirname,
      projectService: { allowDefaultProject: ['*.ts'] },
    },
  },
});

const withoutDom = {
  parserOptions: {
    projectService: false,
    project: './__fixtures__/base-ui-utils/tsconfig.json',
  },
};

const fixCase0 = [
  "'use client';",
  "import * as React from 'react'; // Keep this comment with React.",
  'export function useExample() {',
  '  React.useRef(null);',
  '  React.useLayoutEffect(() => {});',
  "  React['useLayoutEffect'](() => {});",
  '}',
].join('\n');

const fixedLayoutEffects = [
  "'use client';",
  "import * as React from 'react'; // Keep this comment with React.",
  "import { useIsoLayoutEffect } from '@base-ui/utils/useIsoLayoutEffect';",
  'export function useExample() {',
  '  React.useRef(null);',
  '  useIsoLayoutEffect(() => {});',
  '  useIsoLayoutEffect(() => {});',
  '}',
].join('\n');

const fixCase1 = [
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

const fixCase2 = [
  "import * as React from 'react';",
  "import * as OtherReact from 'react';",
  'export const effect = React.useLayoutEffect;',
  'export function useExample() {',
  '  React.useLayoutEffect?.(() => {});',
  '  OtherReact.useLayoutEffect(() => {});',
  '}',
].join('\n');

ruleTester.run(
  'no-global-realm-access',
  /** @type {any} */ (muiPlugin.rules?.['no-global-realm-access']),
  {
    valid: [
      {
        name: 'allows application globals whose declarations only resemble DOM APIs',
        filename: '__fixtures__/base-ui-utils/project.d.ts',
        languageOptions: withoutDom,
        code: `declare global {
            var document: { activeElement: string, title: string };
            var window: { innerWidth: number };
            var HTMLWidgetElement: new () => object;
          }
          export const title = document.title;
          export const width = window.innerWidth;
          export const widget = (value: unknown) => value instanceof globalThis.HTMLWidgetElement;`,
      },
      "const available = typeof globalThis.window !== 'undefined';",
      'function read(window: Window, document: Document) { return [window, document]; }',
      'document.contains(null); globalThis.document?.contains(null); window.document.contains(null);',
      'document.activeElement; globalThis.document?.activeElement; window.document.activeElement;',
      'window.setTimeout(() => {}, 0); window.requestAnimationFrame(() => {});',
      'export const check = (value: unknown) => value instanceof window.Text;',
    ],
    invalid: [
      {
        name: 'reports browser self access and allows a locally bound self',
        code: `export const body = self.document.body;
        export const width = globalThis.self.innerWidth;
        export const local = (self: Window) => self.document.body;`,
        errors: [
          { line: 1, messageId: 'realm', data: { utility: 'ownerWindow' } },
          { line: 2, messageId: 'realm', data: { utility: 'ownerWindow' } },
        ],
      },
      {
        name: 'reports global realm access and allows SSR checks and local owners',
        code: `export const title = document.title;
        export const width = window.innerWidth;
        export const body = globalThis.document.body;
        export const isBrowser = typeof window !== 'undefined';
        export function readWindow(window: Window) { return window.setTimeout(() => {}, 0); }
        export function readDocument(document: Document) { return document.title; }
        export function readGlobal(globalThis: { window: Window }) { return globalThis.window.innerWidth; }`,
        errors: [
          { line: 1, messageId: 'realm', data: { utility: 'ownerDocument' } },
          { line: 2, messageId: 'realm', data: { utility: 'ownerWindow' } },
          { line: 3, messageId: 'realm', data: { utility: 'ownerDocument' } },
        ],
      },
      {
        name: 'reports global realm values in aliases, destructuring and default arguments',
        code: `export const doc = document;
      export const { body } = document;
      export const install = (root = window) => root.addEventListener('click', () => {});
      export const qualified = globalThis.window;
      export const local = (window: Window, document: Document) => [window, document];
      export const available = typeof window !== 'undefined';`,
        errors: [
          { line: 1, messageId: 'realm', data: { utility: 'ownerDocument' } },
          { line: 2, messageId: 'realm', data: { utility: 'ownerDocument' } },
          { line: 3, messageId: 'realm', data: { utility: 'ownerWindow' } },
          { line: 4, messageId: 'realm', data: { utility: 'ownerWindow' } },
        ],
      },
    ],
  },
);

ruleTester.run(
  'no-global-dom-instanceof',
  /** @type {any} */ (muiPlugin.rules?.['no-global-dom-instanceof']),
  {
    valid: [
      {
        name: 'allows application globals whose declarations only resemble DOM APIs',
        filename: '__fixtures__/base-ui-utils/project.d.ts',
        languageOptions: withoutDom,
        code: `declare global {
            var document: { activeElement: string, title: string };
            var window: { innerWidth: number };
            var HTMLWidgetElement: new () => object;
          }
          export const title = document.title;
          export const width = window.innerWidth;
          export const widget = (value: unknown) => value instanceof globalThis.HTMLWidgetElement;`,
      },
      'export const check = (value: unknown, realm: typeof window, Node: typeof globalThis.Node) => [value instanceof Node, value instanceof realm.Text, value instanceof realm.DocumentFragment];',
    ],
    invalid: [
      {
        name: 'reports global DOM constructors and allows local and owner-realm constructors',
        code: `export const check = (value: unknown) => [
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
        export const owner = (value: unknown, realm: typeof window) => value instanceof realm.Node;`,
        errors: [
          { line: 2, messageId: 'constructor', data: { name: 'Node', guard: '`isNode(value)`' } },
          {
            line: 3,
            messageId: 'constructor',
            data: { name: 'Element', guard: '`isElement(value)`' },
          },
          {
            line: 4,
            messageId: 'constructor',
            data: { name: 'Document', guard: '`isNode(value)` with a document node type check' },
          },
          { line: 5, messageId: 'window' },
          {
            line: 6,
            messageId: 'constructor',
            data: { name: 'ShadowRoot', guard: '`isShadowRoot(value)`' },
          },
          {
            line: 7,
            messageId: 'constructor',
            data: { name: 'HTMLButtonElement', guard: '`isHTMLElement(value)` with a tag check' },
          },
          {
            line: 8,
            messageId: 'constructor',
            data: { name: 'SVGElement', guard: '`isElement(value)` with an SVG namespace check' },
          },
          {
            line: 9,
            messageId: 'constructor',
            data: { name: 'HTMLElement', guard: '`isHTMLElement(value)`' },
          },
          {
            line: 10,
            messageId: 'constructor',
            data: {
              name: 'SVGSVGElement',
              guard: '`isElement(value)` with an SVG namespace and tag check',
            },
          },
        ],
      },
      {
        name: 'reports global Text and DocumentFragment checks and allows owner-window constructors',
        code: `export const check = (value: unknown, realm: typeof window) => [
        value instanceof Text,
        value instanceof DocumentFragment,
        value instanceof window.Text,
        value instanceof realm.Text,
        value instanceof realm.DocumentFragment,
      ];`,
        errors: [
          {
            line: 2,
            messageId: 'constructor',
            data: { name: 'Text', guard: '`isNode(value)` with a text node type check' },
          },
          {
            line: 3,
            messageId: 'constructor',
            data: {
              name: 'DocumentFragment',
              guard: '`isNode(value)` with a document fragment node type check',
            },
          },
          {
            line: 4,
            messageId: 'constructor',
            data: { name: 'Text', guard: '`isNode(value)` with a text node type check' },
          },
        ],
      },
    ],
  },
);

ruleTester.run(
  'no-native-element-closest',
  /** @type {any} */ (muiPlugin.rules?.['no-native-element-closest']),
  {
    valid: [],
    invalid: [
      {
        name: 'reports inherited native closest and allows custom methods',
        code: `export const native = (node?: HTMLButtonElement) => node?.closest('form');
        export const custom = (node: { closest(selector: string): string }) => node.closest('form');`,
        errors: [{ line: 1, messageId: 'native' }],
      },
    ],
  },
);

ruleTester.run(
  'no-native-node-contains',
  /** @type {any} */ (muiPlugin.rules?.['no-native-node-contains']),
  {
    valid: [],
    invalid: [
      {
        name: 'reports native contains on node types and allows token lists and custom methods',
        code: `export function check(doc: Document, text: Text | undefined, node: Element) {
          const classes = node.classList;
          return [
            doc.contains(text ?? null),
            text?.['contains'](node),
            node.classList.contains('open'),
            classes.contains('open'),
          ];
        }
        export const custom = (node: { contains(value: string): boolean }) => node.contains('open');`,
        errors: [
          { line: 4, messageId: 'native' },
          { line: 5, messageId: 'native' },
        ],
      },
    ],
  },
);

ruleTester.run(
  'no-native-active-element',
  /** @type {any} */ (muiPlugin.rules?.['no-native-active-element']),
  {
    valid: [],
    invalid: [
      {
        name: 'reports native activeElement and allows custom properties',
        code: `export const read = (root?: Document | ShadowRoot) => root?.['activeElement'];
        export const focused = document.activeElement;
        export const framed = window.document.activeElement;
        export const global = globalThis.document?.activeElement;
        export const custom = (state: { activeElement: string }) => state.activeElement;`,
        errors: [
          { line: 1, messageId: 'native' },
          { line: 2, messageId: 'native' },
          { line: 3, messageId: 'native' },
          { line: 4, messageId: 'native' },
        ],
      },
      {
        name: 'reports destructured native focus properties and allows custom objects',
        code: `export function read(doc: Document, root: ShadowRoot, custom: { activeElement: string }) {
        const { activeElement } = doc;
        const { ['activeElement']: focused } = root;
        let assigned;
        ({ activeElement: assigned } = root);
        const { activeElement: label } = custom;
        return [activeElement, focused, assigned, label];
      }`,
        errors: [
          { line: 2, messageId: 'native' },
          { line: 3, messageId: 'native' },
          { line: 5, messageId: 'native' },
        ],
      },
    ],
  },
);

ruleTester.run('no-global-timers', /** @type {any} */ (muiPlugin.rules?.['no-global-timers']), {
  valid: [
    {
      name: 'allows application globals that share names with browser timers',
      filename: '__fixtures__/base-ui-utils/project.d.ts',
      languageOptions: withoutDom,
      code: `declare global {
            var window: { setTimeout(callback: () => void): void };
            function requestAnimationFrame(callback: () => void): void;
          }
          export function run(callback: () => void) {
            window.setTimeout(callback);
            requestAnimationFrame(callback);
            globalThis.requestAnimationFrame(callback);
          }`,
    },
    'export type Timer = typeof setTimeout; export type Animation = typeof globalThis.requestAnimationFrame; export type Timeout = typeof window.setTimeout;',
    'export function schedule(realm: Window, setTimeout: () => void) { setTimeout(); realm.setTimeout(() => {}, 0); realm.requestAnimationFrame(() => {}); }',
    "import { setTimeout } from 'node:timers'; setTimeout(() => {}, 0);",
  ],
  invalid: [
    {
      name: 'reports global timers once and allows imported and realm-specific timers',
      code: `import { setTimeout } from './scheduler';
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
        export const local = (globalThis: Window) => globalThis.setTimeout(() => {}, 0);`,
      errors: [
        { line: 3, messageId: 'timer', data: { utility: 'useTimeout' } },
        { line: 4, messageId: 'timer', data: { utility: 'useTimeout' } },
        { line: 5, messageId: 'timer', data: { utility: 'useAnimationFrame' } },
        { line: 6, messageId: 'timer', data: { utility: 'useAnimationFrame' } },
        { line: 7, messageId: 'timer', data: { utility: 'useAnimationFrame' } },
        { line: 8, messageId: 'timer', data: { utility: 'useAnimationFrame' } },
        { line: 9, messageId: 'timer', data: { utility: 'useTimeout' } },
      ],
    },
    {
      name: 'allows erased timer queries and reports runtime references',
      code: `export type Callback = typeof setTimeout;
      export type Animation = typeof globalThis.requestAnimationFrame;
      export type BrowserTimeout = typeof window.setTimeout;
      export const schedule = setTimeout;
      export const animate = globalThis.requestAnimationFrame;`,
      errors: [
        { line: 4, messageId: 'timer', data: { utility: 'useTimeout' } },
        { line: 5, messageId: 'timer', data: { utility: 'useAnimationFrame' } },
      ],
    },
    {
      code: 'setTimeout(() => {}, 0);',
      errors: [{ messageId: 'timer', data: { utility: 'useTimeout' } }],
    },
  ],
});

ruleTester.run(
  'no-react-use-layout-effect',
  /** @type {any} */ (muiPlugin.rules?.['no-react-use-layout-effect']),
  {
    valid: [fixedLayoutEffects],
    invalid: [
      {
        name: 'reports React layout effects and allows a local object with the same API',
        code: `import * as React from 'react';
        import * as ReactAlias from 'react';
        export function useExample() {
          React.useLayoutEffect(() => {});
          ReactAlias.useLayoutEffect(() => {});
        }
        export function useLocal(React: { useLayoutEffect(): void }) { React.useLayoutEffect(); }`,
        errors: [
          { line: 4, messageId: 'hook' },
          { line: 5, messageId: 'hook' },
        ],
      },
      {
        name: 'reports destructured React layout effects and allows local objects',
        code: `import * as React from 'react';
      export const { useLayoutEffect: useEffect } = React;
      export function local(React: { useLayoutEffect(): void }) {
        const { useLayoutEffect } = React;
        return useLayoutEffect;
      }`,
        errors: [{ line: 2, messageId: 'hook' }],
      },
      {
        name: 'adds one utility import over two fix passes',
        code: fixCase0,
        errors: [
          { messageId: 'hook', line: 5 },
          { messageId: 'hook', line: 6 },
        ],
        output: [
          fixedLayoutEffects.replace(
            '  useIsoLayoutEffect(() => {});\n}',
            "  React['useLayoutEffect'](() => {});\n}",
          ),
          fixedLayoutEffects,
        ],
      },
      {
        name: 'reuses a visible alias and leaves shadowed calls alone',
        code: fixCase1,
        errors: [
          { messageId: 'hook', line: 4 },
          { messageId: 'hook', line: 10 },
        ],
        output: fixCase1.replace('React.useLayoutEffect', 'useIsoEffect'),
      },
      {
        name: 'fixes a direct call when an exported React reference survives',
        code: [
          "import * as React from 'react';",
          'export const effect = React.useLayoutEffect;',
          'export function useExample() { React.useLayoutEffect(() => {}); }',
        ].join('\n'),
        errors: [
          { line: 2, messageId: 'hook' },
          { line: 3, messageId: 'hook' },
        ],
        output: [
          "import * as React from 'react';",
          "import { useIsoLayoutEffect } from '@base-ui/utils/useIsoLayoutEffect';",
          'export const effect = React.useLayoutEffect;',
          'export function useExample() { useIsoLayoutEffect(() => {}); }',
        ].join('\n'),
      },
      {
        name: 'leaves a call unfixed when a module binding conflicts with the utility import',
        code: [
          "import * as React from 'react';",
          'export const useIsoLayoutEffect = () => {};',
          'export function useExample() {',
          '  React.useRef(null);',
          '  React.useLayoutEffect(() => {});',
          '}',
        ].join('\n'),
        errors: [{ line: 5, messageId: 'hook' }],
        output: null,
      },
      {
        name: 'leaves optional calls, reads, and the last React reference intact',
        code: fixCase2,
        errors: [
          { messageId: 'hook', line: 3 },
          { messageId: 'hook', line: 5 },
          { messageId: 'hook', line: 6 },
        ],
        output: null,
      },
    ],
  },
);

ruleTester.run('no-event-target', /** @type {any} */ (muiPlugin.rules?.['no-event-target']), {
  valid: [
    'const read = (event: { target: string }) => event.target;',
    'const read = (event: { nativeEvent: { target: string } }) => event.nativeEvent.target;',
    'const read = (event: Event) => event.currentTarget;',
  ],
  invalid: [
    {
      name: 'reports native event targets, including inherited and destructured properties',
      code: `export function read(pointer: PointerEvent, optional?: Event) {
        const { target: original } = pointer;
        return [pointer.target, optional?.['target'], original];
      }`,
      errors: [
        { messageId: 'native', line: 2 },
        { messageId: 'native', line: 3 },
        { messageId: 'native', line: 3 },
      ],
      output: null,
    },
    {
      name: 'reports the native event carried by a wrapper',
      code: 'const read = (wrapper: { nativeEvent: Event }) => wrapper.nativeEvent.target;',
      errors: [{ messageId: 'native', line: 1 }],
    },
  ],
});
