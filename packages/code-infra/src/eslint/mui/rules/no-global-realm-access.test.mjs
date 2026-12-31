import muiPlugin from '../index.mjs';
import { ruleTester, withoutDom } from './__fixtures__/base-ui-utils/ruleTester.mjs';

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
