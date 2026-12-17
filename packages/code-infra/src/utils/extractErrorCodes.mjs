/* eslint-disable no-console */
import { transformAsync } from '@babel/core';
import babelSyntaxJsx from '@babel/plugin-syntax-jsx';
import babelSyntaxTypescript from '@babel/plugin-syntax-typescript';
import minifyErrorsPlugin from '@mui/internal-babel-plugin-minify-errors';
import { globby } from 'globby';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { mapAsync } from 'es-toolkit/array';

import { getWorkspacePackages } from './pnpm.mjs';
import { BASE_IGNORES } from './build.mjs';

const PLAIN_TS_EXTENSION = /\.[cm]?ts$/;

/**
 * @typedef {Object} Args
 * @property {string} [sourceGlob] - Restrict extraction to this source glob, relative to the current directory.
 * @property {string} errorCodesPath - The output path to write the extracted error codes.
 * @property {string[]} [skip=[]] - List of package names to skip. By default, all workspace packages are considered.
 * @property {import('@mui/internal-babel-plugin-minify-errors').Options['detection']} [detection='opt-in'] - The detection strategy to use when extracting error codes.
 */

/**
 * Gets all relevant files for a package to parse.
 *
 * @param {import('./pnpm.mjs').PublicPackage} pkg
 * @returns {Promise<string[]>} An array of file paths.
 */
async function getFilesForPackage(pkg) {
  const srcPath = path.join(pkg.path, 'src');
  const srcPathExists = await fs
    .stat(srcPath)
    .then((stat) => stat.isDirectory())
    .catch(() => false);
  // Implementation to extract error codes from all files in the directory
  const cwd = srcPathExists ? srcPath : pkg.path;
  const files = await globby('**/*.{js,ts,jsx,tsx,cjs,mjs,cts}', {
    ignore: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      'scripts',
      '**/__{tests,fixtures,mock,mocks}__/**',
      ...BASE_IGNORES,
    ],
    cwd,
  });
  return files.map((file) => path.join(cwd, file));
}

/**
 * Extracts error codes from all files in a directory.
 * @param {string[]} files
 * @param {Set<string | Error>} errors
 * @param {import('@mui/internal-babel-plugin-minify-errors').Options['detection']} [detection='opt-in']
 */
export async function extractErrorCodesForFiles(files, errors, detection = 'opt-in') {
  await mapAsync(
    files,
    async (fullPath) => {
      const code = await fs.readFile(fullPath, 'utf8');
      // Plain .ts files must not get the JSX parser: `<T = unknown>(x) => x` would be read as JSX.
      const isPlainTs = PLAIN_TS_EXTENSION.test(fullPath);
      // Replicate how Babel is run when preparing the source to be published on npm, so we can extract the same messages.
      await transformAsync(code, {
        filename: fullPath,
        sourceType: 'module',
        plugins: [
          [babelSyntaxTypescript, { isTSX: !isPlainTs }],
          ...(isPlainTs ? [] : [babelSyntaxJsx]),
          [minifyErrorsPlugin, { collectErrors: errors, detection }],
        ],
        configFile: false,
        babelrc: false,
        browserslistConfigFile: false,
        code: false,
      });
    },
    { concurrency: 30 },
  );
}

/**
 * Extracts error codes from all workspace packages.
 * @param {Args} args
 */
export default async function extractErrorCodes(args) {
  /**
   * @type {Set<string | Error>}
   */
  const errors = new Set();

  // Find relevant files

  const { skip: skipPackages = [], errorCodesPath, detection = 'opt-in', sourceGlob } = args;
  let filesToProcess;

  if (sourceGlob) {
    filesToProcess = await globby(sourceGlob, { ignore: BASE_IGNORES });
  } else {
    const basePackages = await getWorkspacePackages({ publicOnly: true });

    const packages = basePackages.filter(
      (pkg) => !pkg.name.startsWith('@mui/internal-') && !skipPackages.includes(pkg.name),
    );

    const files = await Promise.all(packages.map((pkg) => getFilesForPackage(pkg)));
    packages.forEach((pkg, index) => {
      console.log(
        `🔍 ${pkg.name}: Found ${files[index].length} file${files[index].length > 1 ? 's' : ''}`,
      );
    });

    filesToProcess = files.flat();
  }

  console.log(`🔍 Extracting error codes from ${filesToProcess.length} files...`);
  await extractErrorCodesForFiles(filesToProcess, errors, detection);

  // Partition collected entries into valid messages and unminifyable errors.
  /** @type {string[]} */
  const messages = [];
  /** @type {Error[]} */
  const unminifyableErrors = [];
  for (const entry of errors) {
    if (typeof entry === 'string') {
      messages.push(entry);
    } else {
      unminifyableErrors.push(entry);
    }
  }

  // Write error codes to the specified file.
  const errorCodeFilePath = path.resolve(errorCodesPath);
  const fileExists = await fs
    .stat(errorCodeFilePath)
    .then((stat) => stat.isFile())
    .catch((ex) => {
      if (ex.code === 'ENOENT') {
        return false;
      }
      return new Error(ex.message);
    });

  if (fileExists instanceof Error) {
    throw fileExists;
  }
  /**
   * @type {Record<string, string>}
   */
  const existingErrorCodes =
    fileExists === true ? JSON.parse(await fs.readFile(errorCodeFilePath, 'utf-8')) : {};
  const inverseLookupCode = new Map(
    Object.entries(existingErrorCodes).map(([key, value]) => [value, Number(key)]),
  );
  const originalErrorCount = inverseLookupCode.size;
  let newErrorCodeStart =
    inverseLookupCode.size > 0 ? Math.max(...Array.from(inverseLookupCode.values())) : 0;

  if (newErrorCodeStart !== originalErrorCount) {
    console.warn(
      `⚠️ Warning: Detected a gap in the error codes. Current max code is ${newErrorCodeStart}, but there are only ${originalErrorCount} existing codes.\nThis can happen when codes have been removed. New codes will continue from the highest existing code.`,
    );
  }
  messages.forEach((message) => {
    if (!inverseLookupCode.has(message)) {
      inverseLookupCode.set(message, newErrorCodeStart + 1);
      newErrorCodeStart += 1;
    }
  });
  const finalErrorCodes = Array.from(inverseLookupCode.entries()).reduce((acc, [message, code]) => {
    acc[code] = message;
    return acc;
  }, /** @type {Record<string, string>} */ ({}));
  if (!fileExists) {
    await fs.mkdir(path.dirname(errorCodeFilePath), { recursive: true });
  }
  const newErrorCount = inverseLookupCode.size - originalErrorCount;
  if (newErrorCount === 0) {
    console.log(`✅ No new error codes found.`);
  } else {
    console.log(
      `📝 Wrote ${newErrorCount} new error code${newErrorCount > 1 ? 's' : ''} to "${errorCodesPath}"`,
    );
    await fs.writeFile(errorCodeFilePath, `${JSON.stringify(finalErrorCodes, null, 2)}\n`);
  }

  if (unminifyableErrors.length > 0) {
    for (const err of unminifyableErrors) {
      console.error(err.message);
    }
    process.exitCode = unminifyableErrors.length;
  }
}
