import { RuleTester } from 'eslint';
import parser from '@typescript-eslint/parser';
import { describe, it } from 'vitest';
import { esm, namedExports, jsdocTypes } from './docsRules.mjs';

RuleTester.describe = describe;

RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parser } });

tester.run('esm', esm, {
  valid: [
    "import fs from 'node:fs'; export { fs };",
    "function load(require) { return require('local'); }",
    'const module = { exports: {} }; module.exports.x = 1;',
    'const exports = {}; exports.x = 1;',
    'const module = {}; module.other = 1;',
    'import Value = Namespace.Value;',
    "declare module 'external' { const value: string; export = value; }",
    "declare module 'external' { import Value = require('value'); }",
  ],
  invalid: [
    { code: "require('node:fs');", errors: [{ messageId: 'esm' }] },
    { code: 'module.exports = {};', errors: [{ messageId: 'esm' }] },
    { code: "module['exports'] = {};", errors: [{ messageId: 'esm' }] },
    { code: 'exports.x = 1;', errors: [{ messageId: 'esm' }] },
    { code: "import fs = require('node:fs');", errors: [{ messageId: 'esm' }] },
    { code: 'const value = {}; export = value;', errors: [{ messageId: 'esm' }] },
  ],
});

tester.run('named-exports', namedExports, {
  valid: [
    'export const value = 1;',
    "export { default as value } from './value';",
    "declare module 'external' { export default function value(): void; }",
  ],
  invalid: [
    { code: 'export default 1;', errors: [{ messageId: 'named' }] },
    { code: 'const value = 1; export { value as default };', errors: [{ messageId: 'named' }] },
    { code: "export { value as default } from './value';", errors: [{ messageId: 'named' }] },
  ],
});

tester.run('jsdoc-types', jsdocTypes, {
  valid: [
    '/** @param value - A description. */ function load(value: string) {}',
    '// @param {string} value',
    '/** Discuss @typedef in prose. */',
    "const example = '/** @typedef {string} Value */';",
  ],
  invalid: [
    {
      code: '/** @param {string} value */ function load(value) {}',
      errors: [{ messageId: 'types' }],
    },
    { code: '/** @typedef {string} Value */', errors: [{ messageId: 'types' }] },
  ],
});
