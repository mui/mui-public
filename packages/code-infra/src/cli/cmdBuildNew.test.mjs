import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import yargs from 'yargs';

import { makeTempFiles } from '../utils/testUtils.mjs';
import cmdBuildNew from './cmdBuildNew.mjs';

const BASE_CONFIG = path.join(import.meta.dirname, '../babel-config.mjs');

/**
 * @param {Record<string, string>} sources
 * @param {object} [manifest] Extra package.json fields.
 * @param {Record<string, string>} [rootFiles] Files at the workspace root.
 * @param {string[]} [flags] Command-line flags.
 * @returns {Promise<string>} The output directory.
 */
async function buildPackage(sources, manifest, rootFiles, flags = []) {
  const root = await makeTempFiles({
    'pnpm-workspace.yaml': 'packages:\n  - packages/*\n',
    'package.json': JSON.stringify({ name: 'root', private: true }),
    'packages/pkg/.browserslistrc': '[stable]\nchrome 120\n\n[node]\nnode 20\n',
    'packages/pkg/package.json': JSON.stringify({
      name: '@acme/pkg',
      version: '1.0.0',
      type: 'module',
      exports: { '.': './src/index.ts' },
      publishConfig: { directory: 'build' },
      ...manifest,
    }),
    ...rootFiles,
    ...Object.fromEntries(
      Object.entries(sources).map(([name, contents]) => [`packages/pkg/${name}`, contents]),
    ),
  });
  const cwd = path.join(root, 'packages/pkg');
  const previousCwd = process.cwd();
  process.chdir(cwd);
  onTestFinished(() => process.chdir(previousCwd));

  await yargs(['build-new', '--no-buildTypes', ...flags])
    .command(cmdBuildNew)
    .exitProcess(false)
    .fail(false)
    .parseAsync();
  return path.join(cwd, 'build');
}

describe('build-new', () => {
  it('keeps every Next.js font loader call assigned to a const', async () => {
    // Mirrors `nextFonts` in `@mui/internal-core-docs`. Next.js rejects a font loader call that
    // isn't assigned to a const, and `minify: 'dce-only'` inlines single-use ones like `deferred`.
    const outDir = await buildPackage({
      'src/index.ts': [
        "import { Inter } from 'next/font/google';",
        "import localFont from 'next/font/local';",
        "export const inter = Inter({ subsets: ['latin'] });",
        "export const regular = localFont({ src: './fonts/Regular.woff2' });",
        "const deferred = localFont({ src: './fonts/Bold.woff2', preload: false });",
        'export const fonts = [regular, deferred, inter];',
      ].join('\n'),
    });

    const esm = await fs.readFile(path.join(outDir, 'index.js'), 'utf8');
    const calls = [...esm.matchAll(/^(.*)\b(?:localFont|Inter)\(/gm)].map(([, before]) => before);
    expect(calls).toEqual(['const inter = ', 'const regular = ', 'const deferred = ']);
  }, 60_000);

  it('starts CJS files with "use strict" before other directives', async () => {
    const outDir = await buildPackage({
      'src/index.ts': ["'use client';", 'export const value = 1;'].join('\n'),
    });

    const cjs = await fs.readFile(path.join(outDir, 'index.cjs'), 'utf8');
    expect(cjs).toMatch(/^"use strict";\s*["']use client["'];/m);
  }, 60_000);

  it.each([
    ['minifies', 'declares', { imports: { '#formatErrorMessage': './src/formatErrorMessage.ts' } }],
    ['keeps', 'does not declare', {}],
  ])(
    '%s errors without flags when the package %s #formatErrorMessage',
    async (verb, _, manifest) => {
      const outDir = await buildPackage(
        {
          'src/index.ts': "export function fail() {\n  throw new Error('MUI: broken');\n}",
          'src/formatErrorMessage.ts':
            'export default function format(code: number) {\n  return String(code);\n}',
        },
        manifest,
        { 'docs/data/errors/error-codes.json': JSON.stringify({ 7: 'MUI: broken' }) },
      );

      const esm = await fs.readFile(path.join(outDir, 'index.js'), 'utf8');
      expect(esm.includes('format(7)')).toBe(verb === 'minifies');
    },
    60_000,
  );

  it('minifies errors with the default error codes in a workspace Babel config without flags', async () => {
    const outDir = await buildPackage(
      {
        'src/index.ts': "export function fail() {\n  throw new Error('MUI: broken');\n}",
        'src/formatErrorMessage.ts':
          'export default function format(code: number) {\n  return String(code);\n}',
      },
      { imports: { '#formatErrorMessage': './src/formatErrorMessage.ts' } },
      {
        'babel.config.mjs': `export { default } from ${JSON.stringify(BASE_CONFIG)};`,
        'docs/data/errors/error-codes.json': JSON.stringify({ 7: 'MUI: broken' }),
      },
    );

    const esm = await fs.readFile(path.join(outDir, 'index.js'), 'utf8');
    expect(esm).toContain('format(7)');
  }, 60_000);

  it('minifies errors with the flagged error codes and detection in a workspace Babel config', async () => {
    const outDir = await buildPackage(
      {
        'src/index.ts': [
          'export function fail() {',
          "  throw /* minify-error */ new Error('MUI: marked');",
          '}',
          'export function failUnmarked() {',
          "  throw new Error('MUI: unmarked');",
          '}',
        ].join('\n'),
        'src/formatErrorMessage.ts':
          'export default function format(code: number) {\n  return String(code);\n}',
        'custom.json': JSON.stringify({ 8: 'MUI: marked', 9: 'MUI: unmarked' }),
      },
      { imports: { '#formatErrorMessage': './src/formatErrorMessage.ts' } },
      {
        'babel.config.mjs': `export { default } from ${JSON.stringify(BASE_CONFIG)};`,
        'docs/data/errors/error-codes.json': JSON.stringify({
          1: 'MUI: marked',
          2: 'MUI: unmarked',
        }),
      },
      ['--error-codes-path', './custom.json', '--error-codes-detection', 'opt-in'],
    );

    const esm = await fs.readFile(path.join(outDir, 'index.js'), 'utf8');
    expect(esm).toContain('format(8)');
    expect(esm).toContain('new Error("MUI: unmarked")');
    expect(esm).not.toMatch(/format\([129]\)/);
  }, 60_000);

  it('rejects error-code flags in a package without #formatErrorMessage', async () => {
    await expect(
      buildPackage({ 'src/index.ts': 'export const value = 1;' }, {}, {}, [
        '--error-codes-detection',
        'opt-out',
      ]),
    ).rejects.toThrow('Error-code flags need #formatErrorMessage');
  });

  it.each([
    ['hoists', 'peer dependency', { peerDependencies: { react: '^19.0.0' } }, true],
    ['does not hoist', 'dev dependency', { devDependencies: { react: '^19.0.0' } }, false],
  ])(
    '%s static JSX when react is a %s',
    async (_verb, _kind, manifest, hoisted) => {
      const outDir = await buildPackage(
        {
          'src/index.ts': "export { Icon } from './Icon';",
          'src/Icon.tsx': 'export function Icon() {\n  return <span />;\n}',
        },
        manifest,
      );

      const esm = await fs.readFile(path.join(outDir, 'Icon.js'), 'utf8');
      expect(esm).toContain('"span"');
      expect(esm.includes('_span ||')).toBe(hoisted);
    },
    60_000,
  );
});
