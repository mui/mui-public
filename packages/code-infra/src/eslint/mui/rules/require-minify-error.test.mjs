/* eslint-disable no-template-curly-in-string -- test fixtures contain source code */
import { readFileSync } from 'node:fs';
import eslint from 'eslint';
import parser from '@typescript-eslint/parser';
import rule from './require-minify-error.mjs';

const ruleTester = new eslint.RuleTester({ languageOptions: { parser } });
const optOut = { detection: 'opt-out' };
const devOnlyBranches = readFileSync(
  new URL(
    '../../../../../babel-plugin-minify-errors/__fixtures__/dev-only-branch/input.js',
    import.meta.url,
  ),
  'utf8',
);

ruleTester.run('require-minify-error', rule, {
  valid: [
    "throw /* minify-error */ new Error('MUI: Something broke. ' + 'Fix it.');",
    'throw /* minify-error: public error */ new TypeError(`MUI: Unexpected ${value}.`);',
    'throw /* minify-error-disabled */ new Error(message);',
    "throw /* minify-error */ (new Error('MUI: Parenthesized'));",
    "const error = /* minify-error */ new Error('Unmarked') + 1;",
    "/* minify-error */ new Error('Unmarked');",
    "const error = /* minify-error */ new Error<string>('MUI: TypeScript');",
    'throw new CustomError();',
    'throw error;',
    "const error = new Error('intentionally unmarked');",
    devOnlyBranches,
    { code: devOnlyBranches, options: [optOut] },
    { code: "throw new Error('MUI: Error');", options: [optOut] },
    { code: 'throw /* minify-error-disabled */ new Error(message);', options: [optOut] },
    { code: "throw /* minify-error-disabled */ new Error('No prefix');", options: [optOut] },
    {
      code: "throw new Error('Product: Error');",
      options: [{ ...optOut, messagePrefix: 'Product: ' }],
    },
    "throw /* minify-error */ new Error('MU' + `I: Error ${value}`);",
    'throw /* minify-error */ new Error();',
  ],
  invalid: [
    {
      code: "throw new Error('MUI: Context is missing.');",
      output: "throw /* minify-error */ new Error('MUI: Context is missing.');",
      errors: [{ messageId: 'missingMinifyComment' }],
    },
    {
      code: "throw new TypeError(\n  'MUI: Expected a function. ' + 'Pass a function.',\n);",
      output:
        "throw /* minify-error */ new TypeError(\n  'MUI: Expected a function. ' + 'Pass a function.',\n);",
      errors: [{ messageId: 'missingMinifyComment' }],
    },
    {
      code: "throw /* minify-error */ new Error('Context is missing.');",
      output: null,
      errors: [{ messageId: 'missingPrefix' }],
    },
    {
      code: "throw /* some other comment */ new Error('MUI: Context is missing.');",
      output:
        "throw /* some other comment */ /* minify-error */ new Error('MUI: Context is missing.');",
      errors: [{ messageId: 'missingMinifyComment' }],
    },
    {
      code: 'throw /* minify-error */ new Error(message);',
      errors: [{ messageId: 'unminifiableMessage' }],
    },
    {
      code: 'const error = new Error(message);',
      options: [optOut],
      errors: [{ messageId: 'unminifiableMessage' }],
    },
    {
      code: "throw /* minify-error */ new Error('MUI: ' + message);",
      errors: [{ messageId: 'unminifiableMessage' }],
    },
    {
      code: "const error = /* minify-error */ new Error('MUI: Error');",
      options: [{ messagePrefix: 'Product: ' }],
      errors: [{ messageId: 'missingPrefix', data: { prefix: 'Product: ' } }],
    },
    {
      code: 'throw /* minify-error */ new Error(`MU${value}` + "I: Error");',
      errors: [{ messageId: 'missingPrefix' }],
    },
    {
      code: "if (process.env.NODE_ENV === 'production') { throw new Error('MUI: Production'); }",
      output:
        "if (process.env.NODE_ENV === 'production') { throw /* minify-error */ new Error('MUI: Production'); }",
      errors: [{ messageId: 'missingMinifyComment' }],
    },
    {
      code: "if (process.env.NODE_ENV !== 'development') { throw new Error('Bad prefix'); }",
      options: [optOut],
      errors: [{ messageId: 'missingPrefix' }],
    },
  ],
});
