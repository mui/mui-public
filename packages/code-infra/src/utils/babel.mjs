/* eslint-disable no-console */
/// <reference types="../untyped-plugins" />

import { findWorkspaceDir } from '@pnpm/find-workspace-dir';
import { $ } from 'execa';
import { globby } from 'globby';
import { statSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { BASE_IGNORES } from './build.mjs';
import { getErrorCodeEntries } from './getErrorCodeEntries.mjs';
import { getReleaseDate } from './releaseDate.mjs';

// Relative to the workspace root, not the current package.
export const DEFAULT_ERROR_CODES_PATH = 'docs/data/errors/error-codes.json';

/**
 * @param {string} workspaceDir
 * @param {string} cwd
 * @param {string | undefined} pathFlag
 * @param {'opt-in' | 'opt-out' | undefined} detectionFlag
 */
export function resolveErrorCodes(workspaceDir, cwd, pathFlag, detectionFlag) {
  const codesPath = pathFlag ?? DEFAULT_ERROR_CODES_PATH;
  return {
    errorCodesPath: path.resolve(/^\.{1,2}[\\/]/.test(codesPath) ? cwd : workspaceDir, codesPath),
    detection: detectionFlag ?? 'opt-out',
  };
}

export const errorCodesOptions = /** @type {const} */ ({
  'error-codes-path': {
    type: 'string',
    requiresArg: true,
    description: `Error codes JSON relative to the workspace (defaults to ${DEFAULT_ERROR_CODES_PATH}). Prefix with ./ or ../ for a package-relative path.`,
  },
  'error-codes-detection': {
    type: 'string',
    choices: ['opt-in', 'opt-out'],
    description: 'Which errors to minify (defaults to opt-out).',
  },
});

/**
 * @param {string} cwd
 * @param {{ imports?: Record<string, unknown> }} packageJson
 * @param {{ 'error-codes-path'?: string, 'error-codes-detection'?: 'opt-in' | 'opt-out' }} args
 */
export async function getBabelConfig(cwd, packageJson, args) {
  const workspaceDir = await findWorkspaceDir(cwd);
  if (!workspaceDir) {
    throw new Error('Workspace directory not found');
  }
  const pathFlag = args['error-codes-path'];
  const detectionFlag = args['error-codes-detection'];
  const hasFlags = pathFlag !== undefined || detectionFlag !== undefined;
  const workspaceConfig = ['babel.config.js', 'babel.config.mjs']
    .map((name) => path.join(workspaceDir, name))
    .find((file) => statSync(file, { throwIfNoEntry: false }));
  const configFile = workspaceConfig ?? path.join(import.meta.dirname, '../babel-config.mjs');
  // Minified errors call the package's `#formatErrorMessage`.
  const hasFormatter = Object.hasOwn(packageJson.imports ?? {}, '#formatErrorMessage');
  if (hasFlags && !hasFormatter) {
    throw new Error(
      'Error-code flags need #formatErrorMessage in the package.json imports, which minified errors call.',
    );
  }
  // Workspace configs may add the minify plugin themselves, so they only get the error codes
  // passed in as flags; defaults would configure it twice.
  if (!hasFormatter || (workspaceConfig && !hasFlags)) {
    return { configFile };
  }

  const { errorCodesPath, detection } = resolveErrorCodes(
    workspaceDir,
    cwd,
    pathFlag,
    detectionFlag,
  );
  if (!statSync(errorCodesPath, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(
      `Missing error codes at ${errorCodesPath}. Pass --error-codes-path pointing to the error codes JSON file.`,
    );
  }

  const contents = await fs.readFile(errorCodesPath, 'utf8');
  try {
    getErrorCodeEntries(JSON.parse(contents));
  } catch (error) {
    throw new Error(`Invalid error codes in ${errorCodesPath}: ${String(error)}`, { cause: error });
  }

  return {
    configFile,
    errorCodesPath,
    detection,
  };
}

/**
 * @param {Pick<import('../cli/packageJson').PackageJson, 'dependencies' | 'peerDependencies'>} packageJson
 */
export function dependsOnReact({ dependencies, peerDependencies }) {
  return dependencies?.react !== undefined || peerDependencies?.react !== undefined;
}

const TO_TRANSFORM_EXTENSIONS = ['.js', '.ts', '.tsx'];

/**
 * @param {string} pkgVersion
 * @returns {Record<string, string>} An object containing version-related environment variables.
 */
export function getVersionEnvVariables(pkgVersion) {
  if (!pkgVersion) {
    throw new Error('No version found in package.json');
  }

  const [versionNumber, prerelease] = pkgVersion.split('-');
  const [major, minor, patch] = versionNumber.split('.');

  if (!major || !minor || !patch) {
    throw new Error(`Couldn't parse version from package.json`);
  }

  return {
    // Only MUI X reads this today, but every package gets it because it's a generic build value.
    MUI_RELEASE_DATE: getReleaseDate(),
    MUI_VERSION: pkgVersion,
    MUI_MAJOR_VERSION: major,
    MUI_MINOR_VERSION: minor,
    MUI_PATCH_VERSION: patch,
    MUI_PRERELEASE: prerelease,
  };
}

/**
 * Copies CommonJS files from one directory to another.
 * @param {Object} param0
 * @param {string} param0.from - The source directory.
 * @param {string} param0.to - The destination directory.
 * @returns {Promise<void>}
 */
export async function cjsCopy({ from, to }) {
  if (
    !(await fs
      .stat(to)
      .then(() => true)
      .catch(() => false))
  ) {
    console.warn(`path ${to} does not exists`);
    return;
  }

  const files = await globby('**/*.cjs', { cwd: from });
  const cmds = files.map((file) => fs.cp(path.resolve(from, file), path.resolve(to, file)));
  await Promise.all(cmds);
}

/**
 * @typedef {Object} ErrorCodeMetadata
 * @property {string} outputPath - The path where the error code file should be written.
 * @property {string} [runtimeModule] - The runtime module to replace the errors with.
 */

/**
 * @param {Object} options
 * @param {boolean} [options.verbose=false] - Whether to enable verbose logging.
 * @param {boolean} [options.optimizeClsx=false] - Whether to enable clsx call optimization transform.
 * @param {boolean} [options.hoistStaticJsx=false] - Whether to hoist static JSX elements out of components.
 * @param {boolean} [options.removePropTypes=true] - Whether to enable removal of React prop types.
 * @param {Object} [options.reactCompiler] - Whether to use the React compiler.
 * @param {string} [options.reactCompiler.reactVersion] - The React version to use with the React compiler.
 * @param {string[]} [options.ignores] - The globs to be ignored by Babel.
 * @param {Awaited<ReturnType<typeof getBabelConfig>>} options.babelConfig
 * @param {Record<string, string>} options.versionEnv
 * @param {string} options.sourceDir - The source directory to build from.
 * @param {string} options.outDir - The output directory for the build.
 * @param {string} options.outExtension - The output file extension for the build.
 * @param {boolean} options.hasLargeFiles - Whether the build includes large files.
 * @param {import('./build.mjs').BundleType} options.bundle - The bundles to build.
 * @param {string} options.babelRuntimeVersion - The version of @babel/runtime to use.
 * @returns {Promise<void>}
 */
export async function build({
  babelConfig,
  sourceDir,
  outDir,
  babelRuntimeVersion,
  hasLargeFiles,
  bundle,
  versionEnv,
  outExtension,
  optimizeClsx = false,
  hoistStaticJsx = false,
  removePropTypes = false,
  verbose = false,
  ignores = [],
  reactCompiler,
}) {
  console.log(
    `Transpiling files to "${path.relative(path.dirname(sourceDir), outDir)}" for "${bundle}" bundle.`,
  );
  const { configFile, errorCodesPath, detection } = babelConfig;
  const reactVersion = reactCompiler?.reactVersion;
  const env = {
    NODE_ENV: 'production',
    BABEL_ENV: bundle === 'esm' ? 'stable' : 'node',
    MUI_BUILD_VERBOSE: verbose ? 'true' : undefined,
    MUI_OPTIMIZE_CLSX: optimizeClsx ? 'true' : undefined,
    MUI_HOIST_STATIC_JSX: hoistStaticJsx ? 'true' : undefined,
    MUI_REMOVE_PROP_TYPES: removePropTypes ? 'true' : undefined,
    MUI_BABEL_RUNTIME_VERSION: babelRuntimeVersion,
    MUI_OUT_FILE_EXTENSION: outExtension ?? '.js',
    ...versionEnv,
    MUI_ERROR_CODES_PATH: errorCodesPath,
    MUI_ERROR_CODES_DETECTION: detection,
    MUI_REACT_COMPILER: reactVersion ? '1' : '0',
    MUI_REACT_COMPILER_REACT_VERSION: reactVersion,
  };
  const res = await $({
    stdio: 'inherit',
    preferLocal: true,
    localDir: import.meta.dirname,
    env: {
      ...process.env,
      ...env,
    },
  })`babel --config-file ${configFile} --extensions ${TO_TRANSFORM_EXTENSIONS.join(',')} ${sourceDir} --out-dir ${outDir} --ignore ${BASE_IGNORES.concat(ignores).join(',')} --out-file-extension ${outExtension !== '.js' ? outExtension : '.js'} --compact ${hasLargeFiles ? 'false' : 'auto'}`;

  if (res.stderr) {
    throw new Error(`Command: '${res.escapedCommand}' failed with \n${res.stderr}`);
  }
  if (verbose) {
    console.log(`Command: '${res.escapedCommand}' succeeded with \n${res.stdout}`);
  }
}
