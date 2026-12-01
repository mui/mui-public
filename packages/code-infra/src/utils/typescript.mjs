/* eslint-disable no-console */
import * as babel from '@babel/core';
import pluginTypescriptSyntax from '@babel/plugin-syntax-typescript';
import pluginResolveImports from '@mui/internal-babel-plugin-resolve-imports';
import { findWorkspaceDir } from '@pnpm/find-workspace-dir';
import pluginRemoveImports from 'babel-plugin-transform-remove-imports';
import { $ } from 'execa';
import { globby } from 'globby';
import * as fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mapAsync } from 'es-toolkit/array';
import * as semver from 'semver';
import { getOutExtension } from '../utils/build.mjs';

const $$ = $({ stdio: 'inherit' });

/**
 * Finds a CLI shim in a directory's node_modules/.bin.
 * @param {string} dir
 * @param {string} name
 * @returns {Promise<string | null>}
 */
async function findBin(dir, name) {
  const binPath = path.join(dir, 'node_modules', '.bin', name);
  const exists = await fs.stat(binPath).then(
    (stat) => stat.isFile(),
    () => false,
  );
  return exists ? binPath : null;
}

/**
 * Resolves the native/JS TypeScript CLI pair from the workspace root's
 * `node_modules/.bin`: tsgo/tsc when the legacy `tsgo` shim exists, tsc/tsc6
 * otherwise, with bare `tsc` from PATH as the JS fallback.
 *
 * @param {string} cwd
 * @returns {Promise<{ native: string | null, js: string }>}
 */
export async function findTscPair(cwd) {
  const workspaceDir = await findWorkspaceDir(cwd);
  if (!workspaceDir) {
    return { native: null, js: 'tsc' };
  }

  const [tsgo, tsc, tsc6] = await Promise.all([
    findBin(workspaceDir, 'tsgo'),
    findBin(workspaceDir, 'tsc'),
    findBin(workspaceDir, 'tsc6'),
  ]);
  if (tsgo) {
    return { native: tsgo, js: 'tsc' };
  }
  return { native: tsc, js: tsc6 ?? 'tsc' };
}

/**
 * @param {string} cwd
 * @returns {Promise<string>} The native binary of the workspace's TypeScript 7, as a path
 * any process can spawn, also on Windows.
 */
export async function findNativeTsc(cwd) {
  const workspaceDir = await findWorkspaceDir(cwd);
  if (!workspaceDir) {
    throw new Error('Workspace directory not found');
  }
  const manifest = path.join(workspaceDir, 'package.json');
  const { dependencies, devDependencies } = JSON.parse(await fs.readFile(manifest, 'utf8'));
  const require = createRequire(manifest);
  const candidates = await Promise.all(
    Object.entries({ ...dependencies, ...devDependencies })
      .filter(([name, spec]) => name === 'typescript' || spec.startsWith('npm:typescript@'))
      .map(async ([name]) => {
        const file = require.resolve(`${name}/package.json`);
        const { version } = JSON.parse(await fs.readFile(file, 'utf8'));
        return { dir: path.dirname(file), version };
      }),
  );
  const native = candidates.find(({ version }) => semver.major(version) >= 7);
  if (!native) {
    throw new Error(
      'Install TypeScript 7 at the workspace root, as "typescript@^7" or under an alias such as "@typescript/native".',
    );
  }
  // `node_modules/.bin/tsc` is a shell script on Windows, which can't be spawned without a shell.
  const { default: getExePath } = await import(
    pathToFileURL(path.join(native.dir, 'lib/getExePath.js')).href
  );
  return getExePath();
}

/**
 * @param {string} cwd
 * @returns {Promise<string>} The `tsconfig.build.json` to emit declarations with.
 */
export async function getTsconfig(cwd) {
  const tsconfig = path.join(cwd, 'tsconfig.build.json');

  const exists = await fs.stat(tsconfig).then(
    (file) => file.isFile(),
    () => false,
  );

  if (!exists) {
    throw new Error(
      `Unable to find a tsconfig to build types. Add 'tsconfig.build.json' to '${cwd}'.`,
    );
  }

  return tsconfig;
}

/**
 * Emits TypeScript declaration files.
 * @param {string} tsconfig - The path to the tsconfig.json file.
 * @param {string} outDir - The output directory for the declaration files.
 * @param {Object} options
 * @param {boolean} [options.useTsgo] - Whether to use the native TypeScript compiler.
 */
export async function emitDeclarations(tsconfig, outDir, options) {
  const { useTsgo = false } = options ?? {};
  const tsconfigDir = path.dirname(tsconfig);
  const rootDir = path.resolve(tsconfigDir, './src');

  const pair = await findTscPair(tsconfigDir);
  const tsgoPath = useTsgo ? pair.native : null;
  if (useTsgo && !tsgoPath) {
    throw new Error(
      '--tsgo flag was passed but no native TypeScript cli was found. Either remove the flag to use the JS compiler or install TypeScript 7 at the workspace root, as "typescript@^7" or under an alias such as "@typescript/native".',
    );
  }

  const tscPath = tsgoPath ?? pair.js;
  console.log(
    tsgoPath
      ? `Using ts-native for declaration emit: ${tscPath}`
      : `Using ${tscPath} for declaration emit`,
  );

  await $$`${tscPath}
    -p ${tsconfig}
    --rootDir ${rootDir}
    --outDir ${outDir}
    --declaration
    --emitDeclarationOnly
    --noEmit false
    --composite false
    --incremental false
    --declarationMap false`;
}

/**
 * @param {string} sourceDirectory
 * @param {string} destinationDirectory
 * @param {Object} [options]
 * @param {boolean} [options.verbose=false]
 */
export async function copyDeclarations(sourceDirectory, destinationDirectory, options = {}) {
  const fullSourceDirectory = path.resolve(sourceDirectory);
  const fullDestinationDirectory = path.resolve(destinationDirectory);

  if (options.verbose) {
    console.log(`Copying declarations from ${fullSourceDirectory} to ${fullDestinationDirectory}`);
  }
  await fs.cp(fullSourceDirectory, fullDestinationDirectory, {
    recursive: true,
    filter: async (src) => {
      // Ignore dotfiles and dot-directories based on basename for cross-platform correctness
      if (path.basename(src).startsWith('.')) {
        // ignore dotfiles
        return false;
      }
      const stats = await fs.stat(src);
      if (stats.isDirectory()) {
        return true;
      }
      return src.endsWith('.d.ts') || src.endsWith('.d.mts') || src.endsWith('.d.cts');
    },
  });
}

/**
 *
 * @param {Object} param0
 * @param {string} param0.inputDir
 * @param {string} param0.buildDir
 * @param {import('../utils/build.mjs').BundleType[]} param0.bundles
 * @param {'module' | 'commonjs'} [param0.packageType]
 * @returns
 */
export async function moveAndTransformDeclarations({ inputDir, buildDir, bundles, packageType }) {
  // d.ts files sit alongside the js files in the build root so the resolve-imports
  // plugin can resolve paths correctly.
  await fs.cp(inputDir, buildDir, {
    recursive: true,
    force: false,
  });

  const dtsFiles = await globby('**/*.d.ts', { absolute: true, cwd: buildDir });
  if (dtsFiles.length === 0) {
    console.log(`No d.ts files found in ${buildDir}. Skipping transformation.`);
    return;
  }

  await mapAsync(
    dtsFiles,
    async (dtsFile) => {
      // Normalize to native separators to make path comparisons reliable on Windows
      const nativeDtsFile = path.normalize(dtsFile);
      const content = await fs.readFile(nativeDtsFile, 'utf8');
      const relativePath = path.relative(buildDir, nativeDtsFile);

      const writesToOriginalPath = bundles.some((bundle) => {
        const newFileExtension = getOutExtension(bundle, {
          isType: true,
          packageType,
        });
        const outFileRelative = relativePath.replace(/\.d\.ts$/, newFileExtension);
        const outFilePath = path.join(buildDir, outFileRelative);
        // Ensure both paths are normalized before comparison (fixes Windows posix vs win32 separators)
        return path.resolve(outFilePath) === path.resolve(nativeDtsFile);
      });

      await Promise.all(
        bundles.map(async (bundle) => {
          const importExtension = getOutExtension(bundle, {
            packageType,
          });
          const newFileExtension = getOutExtension(bundle, {
            isType: true,
            packageType,
          });
          const outFileRelative = relativePath.replace(/\.d\.ts$/, newFileExtension);
          const outFilePath = path.join(buildDir, outFileRelative);

          /** @type {import('@babel/core').PluginItem[]} */
          const babelPlugins = [
            [pluginTypescriptSyntax, { dts: true }],
            [pluginResolveImports, { outExtension: importExtension }],
            [pluginRemoveImports, { test: /\.css$/ }],
          ];
          const result = await babel.transformAsync(content, {
            configFile: false,
            plugins: babelPlugins,
            filename: nativeDtsFile,
          });
          if (typeof result?.code === 'string') {
            await fs.mkdir(path.dirname(outFilePath), { recursive: true });
            await fs.writeFile(outFilePath, result.code);
          } else {
            console.error('failed to transform', dtsFile);
          }
        }),
      );
      if (!writesToOriginalPath) {
        await fs.unlink(nativeDtsFile);
      }
    },
    { concurrency: 30 },
  );
}

/**
 * Creates TypeScript declaration files for the specified bundles.
 * Types are first created in a temporary directory and then copied to the appropriate bundle directories parallelly.
 * After copying, babel transformations are applied to the copied files because they need to be alongside the actual js files for proper resolution.
 *
 * @param {Object} param0
 * @param {boolean} [param0.verbose = false] - Whether to log additional information while generating and moving declaration files.
 * @param {import('../utils/build.mjs').BundleType[]} param0.bundles - The bundles to create declarations for.
 * @param {string} param0.srcDir - The source directory.
 * @param {string} param0.buildDir - The build directory.
 * @param {string} param0.cwd - The current working directory.
 * @param {boolean} param0.skipTsc - Whether to skip running TypeScript compiler (tsc) for building types.
 * @param {boolean} [param0.useTsgo=false] - Whether to build types using the native TypeScript compiler.
 * @param {'module' | 'commonjs'} [param0.packageType] - The package.json type field.
 */
export async function createTypes({
  bundles,
  srcDir,
  buildDir,
  cwd,
  skipTsc,
  useTsgo = false,
  packageType,
  verbose,
}) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'code-infra-build-tsc-'));

  try {
    await copyDeclarations(srcDir, tmpDir, { verbose });
    if (!skipTsc) {
      const tsconfigPath = await getTsconfig(cwd);
      console.log(`Building types for ${tsconfigPath} in ${tmpDir}`);
      await emitDeclarations(tsconfigPath, tmpDir, { useTsgo });
    }
    await moveAndTransformDeclarations({
      inputDir: tmpDir,
      buildDir,
      bundles,
      packageType,
    });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
