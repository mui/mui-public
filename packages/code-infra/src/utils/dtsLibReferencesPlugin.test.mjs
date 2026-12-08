import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { build } from 'tsdown';
import { expect, it } from 'vitest';

import { dtsLibReferencesPlugin } from './dtsLibReferencesPlugin.mjs';
import { getTsgo, makeTempFiles } from './testUtils.mjs';

const DIRECTIVE = '/// <reference lib="es2020.intl" preserve="true" />';

/**
 * The lines of `code` with a reference directive, by line number.
 * @param {string} code
 */
function getReferences(code) {
  return Object.fromEntries(
    code
      .split('\n')
      .flatMap((line, index) => (line.includes('<reference') ? [[index + 1, line]] : [])),
  );
}

it.each(/** @type {const} */ (['cjs', 'es']))(
  'keeps reference lib directives in %s declarations',
  async (format) => {
    const packageType = format === 'es' ? 'module' : 'commonjs';
    const extension = format === 'es' ? '.d.mts' : '.d.ts';

    // tsgo reports real paths; macOS temp directories sit behind a symlink.
    const cwd = await fs.realpath(
      await makeTempFiles({
        'package.json': JSON.stringify({ type: packageType }),
        'tsconfig.json': JSON.stringify({
          compilerOptions: {
            declaration: true,
            emitDeclarationOnly: true,
            module: 'nodenext',
            moduleResolution: 'nodenext',
            rootDir: 'src',
            types: [],
          },
          include: ['src'],
        }),
        // As in `@mui/material/Unstable_Menu2`.
        'src/index.ts': [DIRECTIVE, "export * from './locales.js';"].join('\n'),
        'src/locales.ts': 'export type Locales = Intl.LocalesArgument;',
        // rolldown-plugin-dts keeps a directive above a declaration.
        'src/format.ts': [
          DIRECTIVE,
          'export declare function format(locales: Intl.LocalesArgument): string;',
        ].join('\n'),
        'consumer.ts': "import type { Locales } from 'pkg'; const locales: Locales = 'en';",
      }),
    );

    const tsc = await getTsgo();

    await build({
      cwd,
      config: false,
      entry: ['src/index.ts', 'src/format.ts'],
      unbundle: true,
      root: 'src',
      outDir: 'node_modules/pkg',
      format,
      tsconfig: 'tsconfig.json',
      dts: { generator: 'tsgo', tsgo: { path: tsc } },
      outExtensions: () => ({ js: format === 'es' ? '.mjs' : '.js' }),
      cjsDefault: false,
      deps: { neverBundle: true },
      inputOptions: { plugins: [dtsLibReferencesPlugin()] },
      report: false,
      logLevel: 'silent',
    });
    await fs.writeFile(
      path.join(cwd, 'node_modules/pkg/package.json'),
      JSON.stringify({
        name: 'pkg',
        type: packageType,
        exports: { '.': { types: `./index${extension}` } },
      }),
    );

    const [index, locales, formatDts] = await Promise.all(
      ['index', 'locales', 'format'].map((name) =>
        fs.readFile(path.join(cwd, 'node_modules/pkg', `${name}${extension}`), 'utf8'),
      ),
    );
    expect(getReferences(index)).toEqual({ 1: DIRECTIVE });
    expect(getReferences(locales)).toEqual({});
    expect(getReferences(formatDts)).toEqual({ 1: DIRECTIVE });

    // Material UI documents `"lib": ["es6", "dom"]` as its minimum, which has no `Intl.LocalesArgument`.
    const { stdout } = await promisify(execFile)(
      tsc,
      ['--ignoreConfig', '--noEmit', '--module', 'nodenext', '--lib', 'es2015', 'consumer.ts'],
      { cwd },
    ).catch((/** @type {{ stdout: string }} */ error) => error);

    expect(stdout).toBe('');
  },
);
