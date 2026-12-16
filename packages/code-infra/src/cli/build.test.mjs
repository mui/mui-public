import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import yargs from 'yargs';
import { makeTempFiles } from '../utils/testUtils.mjs';
import cmdExtractErrorCodes from './cmdExtractErrorCodes.mjs';
import cmdBuild from './cmdBuild.mjs';
import cmdBuildNew from './cmdBuildNew.mjs';

const formatter = { '#formatErrorMessage': '@acme/utils/format' };

/**
 * @param {string} source
 * @param {Record<string, string>} [files]
 * @param {Record<string, string>} [imports]
 */
async function workspace(source, files, imports) {
  const root = await makeTempFiles({
    'package.json': JSON.stringify({ private: true }),
    'pnpm-workspace.yaml': 'packages:\n  - pkg\n',
    'pkg/.browserslistrc': '[stable]\nchrome 120\n\n[node]\nnode 20\n',
    'pkg/package.json': JSON.stringify({
      name: '@acme/pkg',
      version: '1.0.0',
      type: 'module',
      exports: { '.': './src/index.js' },
      publishConfig: { directory: 'build' },
      dependencies: { '@babel/runtime': '^8.0.0' },
      imports,
    }),
    'pkg/src/index.js': source,
    ...files,
  });
  const previous = process.cwd();
  process.chdir(path.join(root, 'pkg'));
  onTestFinished(() => process.chdir(previous));
}

it('extracts error codes into the default file', async () => {
  await workspace('throw /* minify-error */ new Error("oops");');
  await yargs()
    .exitProcess(false)
    .command(cmdExtractErrorCodes)
    .parseAsync(['extract-error-codes']);
  expect(JSON.parse(await fs.readFile('docs/data/error-codes.json', 'utf8'))).toEqual({
    1: 'oops',
  });
});

describe.each(['build', 'build-new'])('%s', (command) => {
  async function build(/** @type {string[]} */ ...flags) {
    await yargs()
      .exitProcess(false)
      .strict()
      .command(cmdBuild)
      .command(cmdBuildNew)
      .parseAsync([command, '--no-buildTypes', ...flags]);
    return fs.readFile('build/index.js', 'utf8');
  }

  it('inlines local midnight in both bundles without a workspace config', async () => {
    vi.setSystemTime(new Date(2025, 5, 12, 18, 30));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    await workspace('export const date = process.env.MUI_RELEASE_DATE;');
    const midnight = JSON.stringify(String(new Date(2025, 5, 12).getTime()));
    expect(await build()).toContain(midnight);
    expect(await fs.readFile('build/index.cjs', 'utf8')).toContain(midnight);
  });

  it('minifies unmarked errors with a package-relative path and opt-out detection', async () => {
    await workspace('throw new Error("oops");', { 'codes.json': '{"42":"oops"}' }, formatter);
    expect(await build('--error-codes-path', '../codes.json')).toContain('new Error("oops")');
    expect(
      await build('--error-codes-path', '../codes.json', '--error-codes-detection', 'opt-out'),
    ).toMatch(/formatErrorMessage\w*\(42\)/);
  });

  it('minifies only marked errors with the default file and detection', async () => {
    await workspace(
      'export const a = /* minify-error */ new Error("oops"); export const b = new Error("keep");',
      {
        'pkg/docs/data/error-codes.json': '{"9":"oops","10":"keep"}',
        'pkg/other.json': '{"23":"oops"}',
        'pkg/src/format.js':
          'export default function formatErrorMessage(code) { return String(code); }',
      },
      { '#formatErrorMessage': './src/format.js' },
    );
    const code = await build();
    expect(code).toMatch(/formatErrorMessage\w*\(9\)/);
    expect(code).toContain('new Error("keep")');
    expect(await fs.readFile('build/index.cjs', 'utf8')).toContain('./format.cjs');
    expect(await build('--error-codes-path', 'other.json')).toMatch(/formatErrorMessage\w*\(23\)/);
  });

  it('uses the workspace js config before mjs even with a formatter', async () => {
    await workspace(
      'export const value = 1;',
      {
        'babel.config.js':
          'module.exports = { plugins: [() => ({ visitor: { NumericLiteral(p) { p.node.value = 77; } } })] };',
        'babel.config.mjs': 'throw Error("wrong config");',
      },
      formatter,
    );
    expect(await build()).toContain('value = 77');
  });

  it.each([
    ['--error-codes-path', 'codes.json'],
    ['--error-codes-detection', 'opt-in'],
  ])('rejects %s with a workspace config', async (flag, value) => {
    await workspace('', { 'babel.config.mjs': 'export default {};' });
    await expect(build(flag, value)).rejects.toThrow(/Remove .*babel\.config\.mjs/);
  });

  it('rejects a missing explicit file instead of using the default', async () => {
    await workspace('', { 'pkg/docs/data/error-codes.json': '{}' });
    await expect(build('--error-codes-path', 'missing.json')).rejects.toThrow(
      /missing.json.*--error-codes-path/,
    );
  });

  it('requires error codes when a formatter is declared', async () => {
    await workspace('', {}, formatter);
    await expect(build()).rejects.toThrow(/#formatErrorMessage.*--error-codes-path/);
  });
});
