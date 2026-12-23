import muiPlugin from '../index.mjs';
import { ruleTester } from './__fixtures__/base-ui-utils/ruleTester.mjs';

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
