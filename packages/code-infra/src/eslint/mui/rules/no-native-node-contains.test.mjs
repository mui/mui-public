import muiPlugin from '../index.mjs';
import { ruleTester } from './__fixtures__/base-ui-utils/ruleTester.mjs';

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
