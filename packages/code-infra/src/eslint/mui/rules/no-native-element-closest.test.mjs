import muiPlugin from '../index.mjs';
import { ruleTester } from './__fixtures__/base-ui-utils/ruleTester.mjs';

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
