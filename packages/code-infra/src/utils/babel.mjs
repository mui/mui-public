/* eslint-disable no-console */
/// <reference types="../untyped-plugins" />

import { findWorkspaceDir } from '@pnpm/find-workspace-dir';
import { isPlainObject } from 'es-toolkit/predicate';
import { $ } from 'execa';
import { globby } from 'globby';
import { statSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { BASE_IGNORES } from './build.mjs';
import { getErrorCodeEntries } from './getErrorCodeEntries.mjs';
import { readPackageJson } from './pnpm.mjs';

export const DEFAULT_ERROR_CODES_PATH = 'docs/data/error-codes.json';

/**
 * @param {string} workspaceDir
 * @returns {Promise<{path?: string, detection?: 'opt-in' | 'opt-out'}>}
 */
async function getWorkspaceErrorCodes(workspaceDir) {
  const manifest = path.join(workspaceDir, 'package.json');
  if (!statSync(manifest, { throwIfNoEntry: false })) {
    return {};
  }

  /** @type {unknown} */
  let settings = await readPackageJson(workspaceDir);
  for (const key of ['code-infra', 'build', 'error-codes']) {
    if (!isPlainObject(settings)) {
      throw new Error(`Expected an object for code-infra.build.error-codes in ${manifest}.`);
    }
    settings = settings[key];
    if (settings === undefined) {
      return {};
    }
  }

  if (
    !isPlainObject(settings) ||
    Object.keys(settings).some((key) => key !== 'path' && key !== 'detection')
  ) {
    throw new Error(
      `Expected code-infra.build.error-codes in ${manifest} to be an object with path or detection.`,
    );
  }
  const { path: codesPath, detection } = settings;
  if (codesPath !== undefined && (typeof codesPath !== 'string' || !codesPath.trim())) {
    throw new Error(
      `Expected code-infra.build.error-codes.path in ${manifest} to be a non-empty string.`,
    );
  }
  if (detection !== undefined && detection !== 'opt-in' && detection !== 'opt-out') {
    throw new Error(
      `Expected code-infra.build.error-codes.detection in ${manifest} to be opt-in or opt-out.`,
    );
  }
  if (codesPath === undefined && detection === undefined) {
    throw new Error(`Set path or detection in code-infra.build.error-codes in ${manifest}.`);
  }
  return { path: codesPath, detection: detection ?? 'opt-out' };
}

/**
 * @param {string} workspaceDir
 * @param {string} cwd
 * @param {string | undefined} pathFlag
 * @param {'opt-in' | 'opt-out' | undefined} detectionFlag
 */
export async function resolveErrorCodes(workspaceDir, cwd, pathFlag, detectionFlag) {
  const defaults = await getWorkspaceErrorCodes(workspaceDir);
  const file = pathFlag ?? defaults.path;
  const detection = detectionFlag ?? defaults.detection;
  if (file === undefined && detection === undefined) {
    return undefined;
  }

  const codesPath = file ?? DEFAULT_ERROR_CODES_PATH;
  return {
    errorCodesPath: path.resolve(/^\.{1,2}[\\/]/.test(codesPath) ? cwd : workspaceDir, codesPath),
    detection,
  };
}

export const errorCodesOptions = /** @type {const} */ ({
  'error-codes-path': {
    type: 'string',
    requiresArg: true,
    description:
      'Error codes JSON relative to the workspace. Prefix with ./ or ../ for a package-relative path.',
  },
  'error-codes-detection': {
    type: 'string',
    choices: ['opt-in', 'opt-out'],
    description: `Which errors to minify (defaults to opt-out). Without a path, uses ${DEFAULT_ERROR_CODES_PATH} in the workspace.`,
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
  const errorCodes = await resolveErrorCodes(
    workspaceDir,
    cwd,
    args['error-codes-path'],
    args['error-codes-detection'],
  );
  for (const name of ['babel.config.js', 'babel.config.mjs']) {
    const configFile = path.join(workspaceDir, name);
    if (statSync(configFile, { throwIfNoEntry: false })) {
      if (errorCodes) {
        throw new Error(
          `Remove ${name} to use code-infra.build.error-codes or the error-code flags, or configure error minification in ${name} instead.`,
        );
      }
      return { configFile };
    }
  }

  const configFile = path.join(import.meta.dirname, '../babel-config.mjs');
  if (!errorCodes) {
    if (Object.hasOwn(packageJson.imports ?? {}, '#formatErrorMessage')) {
      throw new Error(
        'This package declares #formatErrorMessage. Set code-infra.build.error-codes in the workspace package.json or pass --error-codes-path or --error-codes-detection.',
      );
    }
    return { configFile };
  }

  const { errorCodesPath, detection } = errorCodes;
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
    detection: detection ?? 'opt-out',
  };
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
    MUI_RELEASE_DATE: String(new Date().setHours(0, 0, 0, 0)),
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
