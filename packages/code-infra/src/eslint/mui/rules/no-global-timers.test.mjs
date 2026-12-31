import muiPlugin from '../index.mjs';
import { ruleTester, withoutDom } from './__fixtures__/base-ui-utils/ruleTester.mjs';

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
