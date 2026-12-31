import muiPlugin from '../index.mjs';
import { ruleTester } from './__fixtures__/base-ui-utils/ruleTester.mjs';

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
