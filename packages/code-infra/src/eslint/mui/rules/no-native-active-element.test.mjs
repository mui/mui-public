import muiPlugin from '../index.mjs';
import { ruleTester } from './__fixtures__/base-ui-utils/ruleTester.mjs';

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
