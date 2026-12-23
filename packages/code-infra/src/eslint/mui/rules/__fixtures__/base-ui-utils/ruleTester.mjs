import * as path from 'node:path';
import { RuleTester } from '@typescript-eslint/rule-tester';
import parser from '@typescript-eslint/parser';
import globals from 'globals';

export const ruleTester = new RuleTester({
  languageOptions: {
    parser,
    globals: { ...globals.browser, ...globals.node, ...globals.es2020 },
    parserOptions: {
      tsconfigRootDir: path.resolve(import.meta.dirname, '../..'),
      projectService: { allowDefaultProject: ['*.ts'] },
    },
  },
});

export const withoutDom = {
  parserOptions: {
    projectService: false,
    project: './__fixtures__/base-ui-utils/tsconfig.json',
  },
};
