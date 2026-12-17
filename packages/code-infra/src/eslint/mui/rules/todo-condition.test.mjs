import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import eslint from 'eslint';
import parser from '@typescript-eslint/parser';
import { afterAll } from 'vitest';
import rule from './todo-condition.mjs';

const ruleTester = new eslint.RuleTester({
  languageOptions: {
    parser,
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-condition-'));
afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/**
 * @param {string} name
 * @param {Record<string, unknown>} packageJson
 * @returns {string} The path of a file nested in the package.
 */
function fileInPackage(name, packageJson) {
  fs.mkdirSync(path.join(tmpDir, name));
  fs.writeFileSync(path.join(tmpDir, name, 'package.json'), JSON.stringify(packageJson));
  return path.join(tmpDir, name, 'src', 'file.tsx');
}

const inV8 = fileInPackage('v8', { version: '8.4.0' });
const inV9Alpha = fileInPackage('v9-alpha', { version: '9.0.0-alpha.1' });
const inV1 = fileInPackage('v1', { version: '1.2.0' });
const inUnversioned = fileInPackage('unversioned', { private: true });

/** @param {string} code */
const missing = (code) => ({ code, output: null, errors: [{ messageId: 'missing' }] });

/**
 * @param {string} code
 * @param {string} condition
 */
const malformed = (code, condition) => ({
  code,
  output: null,
  errors: [{ messageId: 'malformed', data: { marker: 'TODO', condition } }],
});

/**
 * @param {string} code
 * @param {string} output
 * @param {string} [filename]
 */
const fixed = (code, output, filename) => ({
  code,
  output,
  errors: [{ messageId: 'missing' }],
  ...(filename ? { filename } : {}),
});

/**
 * @param {string} code
 * @param {string} filename
 */
const notFixedIn = (code, filename) => ({ ...missing(code), filename });

ruleTester.run('todo-condition', rule, {
  valid: [
    // Every condition form
    '// TODO [engine:node@>=24]: use Array.fromAsync',
    '// TODO [peer:react@>=20]: drop forwardRef',
    '// TODO [peer:@mui/material@>=9]: drop the fallback',
    '// TODO [next@>=16]: remove this',
    '// TODO [next@>15.2.1]: remove this',
    '// TODO [@mui/material@>=9.0.0-beta.1]: remove this',
    '// TODO [+foo]: use foo',
    '// TODO [-@scope/foo]: remove the shim',
    '// TODO [>=9]: remove this',
    '// TODO [>9.1]: remove this',
    '// TODO [2027-01-01]: remove this',
    '// TODO [acme/lib#17]: remove this',
    '// TODO [#17]: remove this',
    '// TODO [https://github.com/acme/lib/issues/17]: remove this',
    '// TODO [https://github.com/acme/lib/pull/17]: remove this',
    '// TODO [when: all index files are migrated]: remove this',
    // Combinations
    '// TODO [next@>=16, acme/lib#17]: remove this',
    '// TODO [acme/lib#17 & #18]: remove this',
    '// TODO [acme/lib#17 & #18, >=9]: remove this',
    '// TODO [when: the header, footer and sidebar are migrated]: remove this',
    '// TODO [when: the docs are migrated, >=9]: remove this',
    // Markers and authors
    '// FIXME [#17]: remove this',
    '// XXX [#17]: remove this',
    '// HACK [#17]: remove this',
    '// @TODO [#17]: remove this',
    '// todo [#17]: remove this',
    '// TODO @alice [acme/lib#17]: remove this',
    '// TODO (alice) [acme/lib#17]: remove this',
    '// TODO(@alice) [acme/lib#17]: remove this',
    // Block and JSX comments
    '/* TODO [#17]: remove this */',
    `/**
 * Reads the value.
 * TODO [#17]: remove this
 * @todo [when: the docs are migrated]: remove this
 */`,
    'const a = <div>{/* TODO [#17]: remove this */}</div>;',
    '// TODO [#17]:\n// remove this',
    // Prose and strings
    '// Renders the TODO: list of the user',
    '// See the TODO below',
    '// Hack to keep the nested grid aligned',
    '// Todo items are sorted by date',
    '// TODOs are collected by a workflow',
    "// TODO's are collected by a workflow",
    '/* Collects the comments\n * with a TODO: in them. */',
    "const a = 'TODO: remove this';",
    'const a = `\n// TODO: remove this\n`;',
    'const a = <div>TODO: remove this</div>;',
    // Lint directives
    'alert(); // eslint-disable-line no-alert -- TODO: remove this',
    '/* eslint-disable no-alert --\n * TODO: remove this\n */',
    '// @ts-expect-error TODO: remove this',
  ],
  invalid: [
    // No condition
    missing('// TODO'),
    missing('// TODO: clean this up'),
    missing('// TODO clean this up'),
    missing('// TODO @alice: clean this up'),
    missing('// TODO(alice): clean this up'),
    missing('// TODO: clean this up [#17]'),
    missing('// FIXME: clean this up'),
    missing('// XXX: clean this up'),
    missing('// HACK: clean this up'),
    missing('// @TODO: clean this up'),
    missing('// todo: clean this up'),
    missing('/* @todo clean this up */'),
    missing('const a = <div>{/* TODO: clean this up */}</div>;'),
    missing('// The first line.\n// TODO: clean this up'),
    {
      code: `/**
 * TODO: clean this up
 * FIXME [#17]: remove this
 *   HACK: hide this
 */`,
      output: null,
      errors: [
        { messageId: 'missing', line: 2, column: 4, endLine: 2, endColumn: 8 },
        { messageId: 'missing', line: 4, column: 6, endLine: 4, endColumn: 10 },
      ],
    },
    {
      code: '/*\r\n * TODO: clean this up\r\n */',
      output: null,
      errors: [{ messageId: 'missing', line: 2, column: 4 }],
    },

    // Empty
    { code: '// TODO []: clean this up', output: null, errors: [{ messageId: 'empty' }] },
    { code: '// TODO [ ]: clean this up', output: null, errors: [{ messageId: 'empty' }] },

    // Malformed
    malformed('// TODO [next@16]: remove this', 'next@16'),
    malformed('// TODO [next>=16]: remove this', 'next>=16'),
    malformed('// TODO [next@>= 16]: remove this', 'next@>= 16'),
    malformed('// TODO [next@<16]: remove this', 'next@<16'),
    malformed('// TODO [engine:npm@>=11]: remove this', 'engine:npm@>=11'),
    malformed('// TODO [+foo@>=2]: remove this', '+foo@>=2'),
    malformed('// TODO [v9]: remove this', 'v9'),
    malformed('// TODO [2027-13-01]: remove this', '2027-13-01'),
    malformed('// TODO [2027-02-30]: remove this', '2027-02-30'),
    malformed('// TODO [2027-1-1]: remove this', '2027-1-1'),
    malformed('// TODO [lib#17]: remove this', 'lib#17'),
    malformed('// TODO [#0]: remove this', '#0'),
    malformed(
      '// TODO [https://github.com/acme/lib/discussions/17]: remove this',
      'https://github.com/acme/lib/discussions/17',
    ),
    malformed('// TODO [#17 and #18]: remove this', '#17 and #18'),
    malformed('// TODO [#17 & next@>=16]: remove this', '#17 & next@>=16'),
    malformed('// TODO [#17, soon]: remove this', 'soon'),
    malformed('// TODO [#17,]: remove this', '#17,'),
    malformed('// TODO [when:]: remove this', 'when:'),
    malformed('// TODO [when: react@>=19]: remove this', 'when: react@>=19'),
    malformed('// TODO [when: #17]: remove this', 'when: #17'),
    malformed('// TODO [the docs are migrated]: remove this', 'the docs are migrated'),
    malformed('// TODO [#17] remove this', '[#17]'),
    malformed('// TODO [#17: remove once #17 is fixed', '[#17: remove once #17 is fixed'),

    // One awaited link
    fixed(
      '// TODO: remove once acme/lib#17 is fixed',
      '// TODO [acme/lib#17]: remove once acme/lib#17 is fixed',
    ),
    fixed('// TODO: remove once #17 is fixed', '// TODO [#17]: remove once #17 is fixed'),
    fixed('// TODO: skip until #17', '// TODO [#17]: skip until #17'),
    fixed('// FIXME: remove when #17 lands.', '// FIXME [#17]: remove when #17 lands.'),
    fixed(
      '// TODO delete once https://github.com/react/react/issues/32392 is fixed',
      '// TODO [react/react#32392]: delete once https://github.com/react/react/issues/32392 is fixed',
    ),
    fixed(
      "// TODO: Don't skip once a fix for https://github.com/jsdom/jsdom/issues/3029 is released.",
      "// TODO [jsdom/jsdom#3029]: Don't skip once a fix for https://github.com/jsdom/jsdom/issues/3029 is released.",
    ),
    fixed(
      '// TODO: Investigate if `as any` can be removed after acme/lib#17 is resolved.',
      '// TODO [acme/lib#17]: Investigate if `as any` can be removed after acme/lib#17 is resolved.',
    ),
    fixed(
      '// TODO: Remove when acme/lib#17 is fixed.\n// Single-run programs of acme >=8.72.1 run out of memory.',
      '// TODO [acme/lib#17]: Remove when acme/lib#17 is fixed.\n// Single-run programs of acme >=8.72.1 run out of memory.',
    ),
    fixed(
      '// TODO: Once #17 is merged, remove this',
      '// TODO [#17]: Once #17 is merged, remove this',
    ),
    fixed(
      '// @TODO: Remove once #17 is merged and released',
      '// @TODO [#17]: Remove once #17 is merged and released',
    ),
    fixed(
      '// TODO @alice: remove once #17 is fixed',
      '// TODO @alice [#17]: remove once #17 is fixed',
    ),
    fixed(
      '// TODO(alice): remove once #17 is fixed',
      '// TODO(alice) [#17]: remove once #17 is fixed',
    ),
    fixed(
      '// TODO: remove once acme/lib#17 is fixed (see acme/lib#3)',
      '// TODO [acme/lib#17]: remove once acme/lib#17 is fixed (see acme/lib#3)',
    ),
    fixed(
      '// TODO: remove once acme/lib#17 is fixed\n// See acme/lib#3',
      '// TODO [acme/lib#17]: remove once acme/lib#17 is fixed\n// See acme/lib#3',
    ),
    fixed(
      '// TODO: remove this fallback once the fix in\n// acme/lib#17 is released',
      '// TODO [acme/lib#17]: remove this fallback once the fix in\n// acme/lib#17 is released',
    ),
    fixed(
      '/**\n * TODO:\n * remove once #17 is fixed\n *\n * Added in #3.\n */',
      '/**\n * TODO [#17]:\n * remove once #17 is fixed\n *\n * Added in #3.\n */',
    ),
    fixed(
      'const a = <div>{/* TODO: remove once #17 is fixed */}</div>;',
      'const a = <div>{/* TODO [#17]: remove once #17 is fixed */}</div>;',
    ),
    {
      code: '// TODO: remove once #17 is fixed\n// TODO: remove once #18 is fixed',
      output: '// TODO [#17]: remove once #17 is fixed\n// TODO [#18]: remove once #18 is fixed',
      errors: [{ messageId: 'missing' }, { messageId: 'missing' }],
    },

    // Links joined only by "and" or "or"
    fixed(
      '// TODO: remove once acme/lib#17 and acme/lib#18 are fixed',
      '// TODO [acme/lib#17 & acme/lib#18]: remove once acme/lib#17 and acme/lib#18 are fixed',
    ),
    fixed(
      '// TODO: remove once #17 or #18 is fixed',
      '// TODO [#17, #18]: remove once #17 or #18 is fixed',
    ),
    fixed(
      '// TODO: see #3. Remove once #17 and #18 and #19 are closed',
      '// TODO [#17 & #18 & #19]: see #3. Remove once #17 and #18 and #19 are closed',
    ),

    // Other combinations of links
    missing('// TODO: remove once #17, #18, and #19 are fixed'),
    missing('// TODO: remove once #17 and #18 or #19 are fixed'),
    missing('// TODO: remove once #17 is fixed. Added in #3'),
    missing('// TODO: remove once #17 is fixed. Restore once #18 is fixed'),
    missing('// TODO: once #17 is fixed, revert #18'),

    // Background links
    missing('// TODO: clean this up, see acme/lib#17'),
    missing('// TODO: remove this shim (context: acme/lib#17)'),
    missing('// TODO: remove this once Safari is fixed\n// See acme/lib#17'),
    missing('// TODO: acme/lib#17'),
    missing('// TODO: reintroduce what was removed in #17'),
    missing('// TODO: find out why this broke after #17'),
    missing('// TODO: find out why this broke after #17 landed'),
    missing('// TODO: remove, no longer relevant since #17'),

    // Conditions in prose, also next to a link
    missing('// TODO: remove once all index files are migrated'),
    missing('// TODO: remove once Node 24 is the minimum supported version'),
    missing('// TODO: remove once #17 is fixed and Node 24 is the minimum supported version'),
    missing('// TODO: remove once #17 is fixed\n// and Node 24 is the minimum supported version'),
    missing('// TODO: remove once Node 24 is required and #17 is fixed'),
    missing('// TODO: remove when Node 24 is required or once #17 is fixed'),
    missing('// TODO: if Node 24 is required or once #17 is fixed, remove this'),
    missing('// TODO: once Node 24 is required, skip this until #17 is fixed'),
    missing('// TODO: find out why this fails even after #17 is fixed'),
    missing('// TODO: remove once #17 is fixed in Safari 18'),
    missing('// TODO: remove once #17 is fixed, Node 24 is required and the docs are migrated'),
    missing('// TODO: remove once #17 is fixed (or Node 24 is required)'),
    missing('// TODO: remove once #17 is not planned'),
    missing('// TODO: remove once lib#17 is fixed'),
    missing('// TODO: remove once https://github.com/acme/lib/discussions/17 is closed'),
    missing(
      '// TODO: remove once https://github.com/acme/lib/issues/17#issuecomment-1 is resolved',
    ),
    // A trailing comment doesn't continue in the next one
    missing('alert(); // TODO: remove this\nalert(); // once #17 is fixed'),

    // Versions of this package
    fixed('// TODO v9: remove this', '// TODO [>=9]: remove this', inV8),
    fixed('// TODO v9.2: remove this', '// TODO [>=9.2]: remove this', inV8),
    fixed('// TODO(v9): remove this', '// TODO [>=9]: remove this', inV8),
    fixed('// TODO: v9 remove this', '// TODO [>=9]: remove this', inV8),
    fixed('// TODO v9 remove this', '// TODO [>=9]: remove this', inV8),
    fixed('// TODO v9 - check this', '// TODO [>=9]: check this', inV8),
    fixed('// TODO v9: remove this, see #17', '// TODO [>=9]: remove this, see #17', inV8),
    fixed('// TODO v9: remove this', '// TODO [>=9]: remove this', inV9Alpha),
    fixed('// TODO v6: remove this', '// TODO [>=6]: remove this', inV8),
    notFixedIn('// TODO v10: remove this', inV8),
    notFixedIn('// TODO v9: remove this', inV1),
    notFixedIn('// TODO v9: remove this', inUnversioned),
    notFixedIn('// TODO v9: remove this once #17 is fixed', inV8),
    notFixedIn('// TODO v8 deprecate, v9 remove', inV8),
    notFixedIn('// TODO v9 remove the warning, v10 remove the prop', inV8),
    notFixedIn('// TODO rows v9: remove this', inV8),
    notFixedIn('// TODO: remove this in v9', inV8),
    notFixedIn('// TODO v9 types are wrong', inV8),
    notFixedIn('// TODO React 19: remove this', inV8),
  ],
});
