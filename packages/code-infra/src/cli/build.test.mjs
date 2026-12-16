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

/** @param {unknown} settings */
function manifest(settings) {
  return JSON.stringify({ private: true, 'code-infra': { build: { 'error-codes': settings } } });
}

function extract(/** @type {string[]} */ ...flags) {
  return yargs()
    .exitProcess(false)
    .command(cmdExtractErrorCodes)
    .parseAsync(['extract-error-codes', ...flags]);
}

it('requires a path or detection mode to extract error codes', async () => {
  await workspace('throw /* minify-error */ new Error("oops");');
  await expect(extract()).rejects.toThrow(/--errorCodesPath.*--detection/);
});

it.each([
  [['--detection', 'opt-in'], '../docs/data/error-codes.json'],
  [['--errorCodesPath', 'codes.json'], '../codes.json'],
  [['--errorCodesPath', './codes.json'], 'codes.json'],
])('extracts error codes to the requested location with %j', async (flags, file) => {
  await workspace('throw /* minify-error */ new Error("oops");');
  await extract(...flags);
  expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ 1: 'oops' });
});

it('shares workspace error codes with extraction and lets flags override each field', async () => {
  await workspace('throw new Error("oops");', {
    'package.json': manifest({ path: 'shared.json' }),
  });
  await extract();
  expect(JSON.parse(await fs.readFile('../shared.json', 'utf8'))).toEqual({ 1: 'oops' });
  await fs.writeFile('src/index.js', 'throw /* minify-error */ new Error("marked");');
  await extract('--detection', 'opt-in');
  expect(JSON.parse(await fs.readFile('../shared.json', 'utf8'))).toEqual({
    1: 'oops',
    2: 'marked',
  });
  await fs.writeFile('src/index.js', 'throw new Error("other");');
  await extract('--errorCodesPath', './local.json');
  expect(JSON.parse(await fs.readFile('local.json', 'utf8'))).toEqual({ 1: 'other' });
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

  // Four builds start eight Babel processes, which can exceed Vitest's default timeout on CI.
  it('inherits the workspace error map and detection independently of CLI overrides', async () => {
    await workspace(
      'throw new Error("oops");',
      {
        'package.json': manifest({ path: 'shared.json', detection: 'opt-in' }),
        'shared.json': '{"12":"oops"}',
        'pkg/local.json': '{"34":"oops"}',
      },
      formatter,
    );
    expect(await build()).toContain('new Error("oops")');
    expect(await build('--error-codes-detection', 'opt-out')).toMatch(
      /formatErrorMessage\w*\(12\)/,
    );
    expect(await build('--error-codes-path', './local.json')).toContain('new Error("oops")');
    expect(
      await build('--error-codes-path', './local.json', '--error-codes-detection', 'opt-out'),
    ).toMatch(/formatErrorMessage\w*\(34\)/);
  }, 30_000);

  it('uses the default workspace file when only detection is configured', async () => {
    await workspace(
      'throw new Error("oops");',
      {
        'package.json': manifest({ detection: 'opt-out' }),
        'docs/data/error-codes.json': '{"56":"oops"}',
      },
      formatter,
    );
    expect(await build()).toMatch(/formatErrorMessage\w*\(56\)/);
  });

  it.each([{ path: 42 }, { detection: 'all' }, { paths: 'wrong.json' }])(
    'rejects invalid workspace error-code settings %j before cleanup',
    async (settings) => {
      await workspace('', { 'package.json': manifest(settings), 'pkg/build/index.js': 'previous' });
      await expect(build()).rejects.toThrow(/code-infra\.build\.error-codes/);
      expect(await fs.readFile('build/index.js', 'utf8')).toBe('previous');
    },
  );

  it('rejects workspace error-code settings alongside a workspace Babel config', async () => {
    await workspace('', {
      'package.json': manifest({ path: 'shared.json' }),
      'babel.config.mjs': 'export default {};',
    });
    await expect(build()).rejects.toThrow(/babel\.config\.mjs.*code-infra\.build\.error-codes/);
  });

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

  it('defaults to opt-out for a workspace path and respects explicit opt-in', async () => {
    await workspace('throw new Error("oops");', { 'codes.json': '{"42":"oops"}' }, formatter);
    expect(
      await build('--error-codes-path', '../codes.json', '--error-codes-detection', 'opt-in'),
    ).toContain('new Error("oops")');
    expect(
      await build('--error-codes-path', '../codes.json', '--error-codes-detection', 'opt-out'),
    ).toMatch(/formatErrorMessage\w*\(42\)/);
    expect(await build('--error-codes-path', 'codes.json')).toMatch(/formatErrorMessage\w*\(42\)/);
  });

  it('uses the workspace default file only when detection is supplied without a path', async () => {
    await workspace(
      'export const a = /* minify-error */ new Error("oops"); export const b = new Error("keep");',
      {
        'docs/data/error-codes.json': '{"9":"oops","10":"keep"}',
        'pkg/other.json': '{"23":"oops"}',
        'pkg/src/format.js':
          'export default function formatErrorMessage(code) { return String(code); }',
      },
      { '#formatErrorMessage': './src/format.js' },
    );
    const code = await build('--error-codes-detection', 'opt-in');
    expect(code).toMatch(/formatErrorMessage\w*\(9\)/);
    expect(code).toContain('new Error("keep")');
    expect(await fs.readFile('build/index.cjs', 'utf8')).toContain('./format.cjs');
    expect(
      await build('--error-codes-path', './other.json', '--error-codes-detection', 'opt-in'),
    ).toMatch(/formatErrorMessage\w*\(23\)/);
  });

  it('preserves the external formatter export in both bundles', async () => {
    await workspace(
      'throw new Error("oops");',
      { 'codes.json': '{"42":"oops"}' },
      { '#formatErrorMessage': '@acme/utils/format.js' },
    );
    const esm = await build('--error-codes-path', 'codes.json');
    expect(esm).toContain('"@acme/utils/format.js"');
    expect(await fs.readFile('build/index.cjs', 'utf8')).toContain(
      'require("@acme/utils/format.js")',
    );
  });

  it('applies the workspace mjs config when it is the only config', async () => {
    await workspace('export const value = 1;', {
      'babel.config.mjs':
        'export default { plugins: [() => ({ visitor: { NumericLiteral(p) { p.node.value = 88; } } })] };',
    });
    expect(await build()).toContain('value = 88');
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

  it.each(['{', '["oops"]', 'null', '{"0":"oops"}', '{"1":42}'])(
    'preserves the previous build when the error codes file contains %s',
    async (contents) => {
      await workspace(
        'throw new Error("oops");',
        {
          'codes.json': contents,
          'pkg/build/index.js': 'export const previous = true;',
        },
        formatter,
      );
      await expect(build('--error-codes-path', 'codes.json')).rejects.toThrow(
        /Invalid error codes.*codes\.json/,
      );
      expect(await fs.readFile('build/index.js', 'utf8')).toBe('export const previous = true;');
    },
  );

  it('rejects a missing explicit file instead of using the default', async () => {
    await workspace('', { 'docs/data/error-codes.json': '{}' });
    await expect(build('--error-codes-path', 'missing.json')).rejects.toThrow(
      /missing.json.*--error-codes-path/,
    );
  });

  it('ignores existing code files when neither flag is supplied', async () => {
    await workspace('throw /* minify-error */ new Error("oops");', {
      'docs/data/error-codes.json': '{"42":"oops"}',
      'pkg/docs/data/error-codes.json': '{"42":"oops"}',
    });
    expect(await build()).toContain('new Error("oops")');
  });

  it.each([false, true])(
    'requires a flag for a formatter even when the default file exists (%s)',
    async (hasFile) => {
      await workspace(
        '',
        hasFile
          ? { 'docs/data/error-codes.json': '{}', 'pkg/docs/data/error-codes.json': '{}' }
          : {},
        formatter,
      );
      await expect(build()).rejects.toThrow(/#formatErrorMessage.*--error-codes-path/);
    },
  );
});
