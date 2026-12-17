import { includeIgnoreFile, fixupConfigRules } from '@eslint/compat';
import eslintJs from '@eslint/js';
import { defineConfig } from 'eslint/config';
import prettier from 'eslint-config-prettier/flat';
import compatPlugin from 'eslint-plugin-compat';
import nPlugin from 'eslint-plugin-n';
import importPlugin from 'eslint-plugin-import';
import jsxA11yPlugin from 'eslint-plugin-jsx-a11y';
import reactPlugin from 'eslint-plugin-react';
import * as mdx from 'eslint-plugin-mdx';
import { configs as reactCompilerPluginConfigs } from 'eslint-plugin-react-compiler';
import reactHooks from 'eslint-plugin-react-hooks';
import unicornPlugin from 'eslint-plugin-unicorn';
import globals from 'globals';
import * as path from 'node:path';
import * as tseslint from 'typescript-eslint';
import fs from 'node:fs';
import { createCoreConfig } from './mui/config.mjs';
import muiPlugin from './mui/index.mjs';
import { EXTENSION_TS } from './extensions.mjs';
import { createJsonConfig } from './jsonConfig.mjs';
import { createNodeSupportConfig } from './nodeSupportConfig.mjs';
import { createPackageJsonConfig } from './packageJsonConfig.mjs';

// The conditions that lint can't check: issue links, as in `[owner/repo#123]`, and `[when: …]`.
// It matches whole brackets only, so that lint still checks a version next to a link.
const ISSUE_LINK = String.raw`(?:[\w.-]+/[\w.-]+)?#\d+`;
const UNCHECKED_TODO_CONDITION = String.raw`\[(?:${ISSUE_LINK}(?:, ${ISSUE_LINK})*|when: [^\]]+)\]`;

/**
 * @param {string} filePath
 * @param {string | undefined} description
 */
function includeIgnoreIfExists(filePath, description) {
  if (fs.existsSync(filePath)) {
    return includeIgnoreFile(filePath, description);
  }
  return [];
}

/**
 * @param {Object} [params]
 * @param {boolean} [params.enableReactCompiler] - Whether to enable React Compiler.
 * @param {boolean} [params.consistentTypeImports] - Whether to enforce consistent type imports. Defaults to `true`.
 * @param {boolean} [params.materialUi] - Whether to enable Material UI specific rules (mui/material-ui-*).
 * @param {boolean} [params.todoConditions] - Whether to require a condition in TODO and FIXME comments, like `TODO [next@>=16]: …`, and report the ones whose condition is met. Defaults to `false`.
 * @param {string} [params.baseDirectory] - The base directory for the configuration.
 * @param {boolean} [params.markdown] - @deprecated Markdown/MDX linting is enabled by default; this option no longer needs to be passed. To skip markdown linting, use eslint ignore patterns for the relevant files.
 * @returns {import('eslint').Linter.Config[]}
 */
export function createBaseConfig({
  enableReactCompiler = false,
  consistentTypeImports = true,
  materialUi = false,
  todoConditions = false,
  markdown = true,
  baseDirectory = process.cwd(),
} = {}) {
  return defineConfig([
    {
      name: 'settings',
      languageOptions: {
        ecmaVersion: 7,
        globals: {
          ...globals.es2020,
          ...globals.browser,
          ...globals.node,
        },
      },
      plugins: {
        mui: muiPlugin,
        // Registered once for all files, so consumers can enable `n/*` rules without registering
        // a second, possibly different, instance of the plugin.
        n: nPlugin,
      },
      settings: {
        react: {
          version: 'detect',
        },
        browserslistOpts: {
          config: path.join(baseDirectory, '.browserslistrc'),
          env: 'stable',
          ignoreUnknownVersions: true,
        },
      },
    },
    includeIgnoreIfExists(path.join(baseDirectory, '.gitignore'), `Ignore rules from .gitignore`),
    includeIgnoreIfExists(path.join(baseDirectory, '.lintignore'), `Ignore rules from .lintignore`),
    createJsonConfig(),
    createNodeSupportConfig(baseDirectory),
    createPackageJsonConfig(),
    prettier,
    // Markdown + MDX linting via eslint-plugin-mdx. Severities for markdown
    // quality checks live in the project's `.remarkrc` (see
    // `@mui/internal-code-infra/remark`), not here.
    markdown
      ? [
          {
            ...mdx.flat,
            rules: {
              ...mdx.flat.rules,
              'mdx/remark': 'error',
            },
          },
          mdx.flatCodeBlocks,
        ]
      : [],
    {
      name: 'Base config',
      files: [`**/*${EXTENSION_TS}`],
      extends: defineConfig([
        eslintJs.configs.recommended,
        // Fix ESLint 10 compatibility for plugins that use deprecated context methods
        ...fixupConfigRules([importPlugin.flatConfigs.recommended, importPlugin.flatConfigs.react]),
        ...fixupConfigRules(jsxA11yPlugin.flatConfigs.recommended),
        ...fixupConfigRules(reactPlugin.configs.flat.recommended),
        ...fixupConfigRules(reactHooks.configs.flat.recommended),
        tseslint.configs.recommended,
        ...fixupConfigRules(importPlugin.flatConfigs.typescript),
        enableReactCompiler ? reactCompilerPluginConfigs.recommended : {},
        compatPlugin.configs['flat/recommended'],
        {
          name: 'core',
          extends: createCoreConfig({ enableReactCompiler, consistentTypeImports, materialUi }),
        },
        // Lint rule to disallow usage of typescript namespaces.We've seen at least two problems with them:
        //   * Creates non-portable types in base ui. [1]
        //   * This pattern [2] leads to broken bundling in codesandbox [3].
        // Gauging the ecosystem it also looks like support for namespaces in tooling is poor and tends to
        // be treated as a deprecated feature.
        // [1] https://github.com/mui/base-ui/pull/2324
        // [2] https://github.com/mui/mui-x/blob/1cf853ed45cf301211ece1c0ca21981ea208edfb/packages/x-virtualizer/src/models/core.ts#L4-L10
        // [3] https://codesandbox.io/embed/kgylpd?module=/src/Demo.tsx&fontsize=12
        {
          rules: {
            '@typescript-eslint/no-namespace': 'error',
          },
        },
        // Part of the migration away from airbnb config. Turned off initially.
        {
          rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-unsafe-function-type': 'off',
            '@typescript-eslint/no-empty-object-type': 'off',
          },
        },
        // New ESLint 10 rules - turned off initially to ease migration
        {
          name: 'ESLint 10 new rules',
          rules: {
            // Requires attaching caught errors as `cause` when re-throwing
            'preserve-caught-error': 'off',
            // Disallows assignments that are never used
            'no-useless-assignment': 'off',
            // Disallows unused vars without explicit init (use @typescript-eslint/no-unused-vars instead)
            'no-unassigned-vars': 'off',
          },
        },
        // @TODO: Remove this once @typescript-eslint/no-shadow supports wrapped functions
        //   See https://github.com/eslint/eslint/pull/20982 (once merged also needs port to `typescript-eslint`)
        {
          name: 'Disabled tseslint-plugins',
          rules: {
            '@typescript-eslint/no-shadow': 'off',
          },
        },
      ]),
    },
    todoConditions
      ? {
          name: 'TODO conditions',
          // Registered with the option only, so that upgrading can't conflict with a repository
          // that registers its own instance of the plugin.
          plugins: { unicorn: unicornPlugin },
          rules: {
            'unicorn/expiring-todo-comments': [
              'error',
              {
                allowWarningComments: false,
                ignore: [UNCHECKED_TODO_CONDITION],
                // Without the default `xxx`, which is mostly used as a placeholder, like `export { XXX }`.
                terms: ['todo', 'fixme'],
              },
            ],
          },
        }
      : [],
    {
      name: 'ESM JS files',
      files: ['**/*.mjs'],
      rules: {
        'import/extensions': [
          'error',
          'ignorePackages',
          {
            js: 'always',
            mjs: 'always',
          },
        ],
      },
    },
  ]);
}
