import muiPlugin from '../index.mjs';
import { ruleTester, withoutDom } from './__fixtures__/base-ui-utils/ruleTester.mjs';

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
