/* eslint-disable no-console */
import { $ } from 'execa';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { mapAsync, uniqBy } from 'es-toolkit/array';
import { findWorkspaceDir } from '@pnpm/find-workspace-dir';
import { resolveExports } from 'resolve-pkg-maps';
import * as semver from 'semver';
import { stringify } from 'yaml';
import { getWorkspacePackages, readPackageJson, writePackageJson } from '../utils/pnpm.mjs';
import { findTscPair } from '../utils/typescript.mjs';

/**
 * @typedef {import('./packageJson').PackageJson} PackageJson
 */

/**
 * @typedef {Object} TypeScriptError
 * @property {string} file `<package>/<path>` for files inside a packed package, otherwise relative
 *   to the consumer project.
 * @property {string} code
 * @property {string} message
 */

/**
 * @typedef {Map<string, string>} EntryPoints Import specifier to the declaration file it resolves
 *   to.
 */

/**
 * The runtime `exports` conditions an ESM consumer on `module: nodenext` matches besides `default`.
 * `types` comes first in every published manifest, so matching it too is what TypeScript does.
 * One kind of consumer is enough: the CommonJS, ESM and bundler declarations are emitted from the
 * same sources, so a divergence between them is a bug in the build, not in the types.
 */
const CONDITIONS = ['import', 'node'];

/**
 * @param {unknown} packageExports
 * @param {string} subpath `''` for the package itself.
 * @param {string[]} conditions
 * @returns {string | undefined} The first target, or `undefined` when the subpath doesn't resolve.
 */
function resolveTarget(packageExports, subpath, conditions) {
  try {
    return resolveExports(
      /** @type {Parameters<typeof resolveExports>[0]} */ (packageExports),
      subpath,
      conditions,
    )[0];
  } catch (error) {
    if (/** @type {{ code?: string }} */ (error).code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') {
      return undefined;
    }
    throw error;
  }
}

/**
 * Lists the modules consumers can import types from under `conditions`. Glob subpaths are skipped:
 * `code-infra build` expands them into concrete entries. Entry points without a runtime target,
 * such as code-infra's `build-env`, are left out: nothing imports them.
 *
 * @param {PackageJson} packageJson A published manifest.
 * @param {string[]} conditions
 * @returns {EntryPoints}
 */
function getTypedEntryPoints(packageJson, conditions) {
  const name = /** @type {string} */ (packageJson.name);
  const types = packageJson.types ?? packageJson.typings;
  const packageExports =
    packageJson.exports ?? (types ? { types, default: packageJson.main ?? './index.js' } : null);
  if (!packageExports) {
    return new Map();
  }
  const subpaths =
    typeof packageExports === 'object' &&
    !Array.isArray(packageExports) &&
    Object.keys(packageExports).some((key) => key.startsWith('.'))
      ? Object.keys(packageExports)
          .filter((key) => !key.includes('*'))
          .map((key) => key.slice(2))
      : [''];
  /** @type {EntryPoints} */
  const entryPoints = new Map();
  for (const subpath of subpaths) {
    const declarations = resolveTarget(packageExports, subpath, ['types', ...conditions]);
    if (
      declarations &&
      /\.d\.[cm]?ts$/.test(declarations) &&
      resolveTarget(packageExports, subpath, conditions)
    ) {
      entryPoints.set(subpath ? `${name}/${subpath}` : name, declarations);
    }
  }
  return entryPoints;
}

/**
 * @param {string} specifier
 * @returns {string}
 */
function createEntryFile(specifier) {
  return `import type * as entry from '${specifier}';\nexport {};\n`;
}

/**
 * `@scope/pkg` → `scope+pkg`, the same file names as @mui/internal-benchmark's `packWorkspace`.
 * `+` cannot appear in a package name, so no two collide.
 *
 * @param {string} packageName
 */
function toFileStem(packageName) {
  return packageName.replace(/^@/, '').replace('/', '+');
}

/**
 * The range of versions that satisfy both `a` and `b`.
 *
 * @param {string} name
 * @param {string} a
 * @param {string} b
 * @returns {string}
 */
function intersectRanges(name, a, b) {
  if (!semver.validRange(a) || !semver.validRange(b)) {
    return a;
  }
  const setsOf = (/** @type {string} */ range) =>
    new semver.Range(range).set.map((comparators) => comparators.map(String).join(' '));
  const intersection = setsOf(a)
    .flatMap((setA) => setsOf(b).map((setB) => `${setA} ${setB}`.trim()))
    .filter((range) => semver.intersects(range, range));
  if (intersection.length === 0) {
    throw new Error(`No version of "${name}" satisfies every peer range: "${a}" and "${b}".`);
  }
  return intersection.join(' || ');
}

/**
 * Parses the errors in `tsc --pretty false` output that point at a file.
 *
 * @param {string} output
 * @returns {TypeScriptError[]}
 */
function parseTypeScriptErrors(output) {
  /** @type {TypeScriptError[]} */
  const errors = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^(.+?)\(\d+,\d+\): error (TS\d+): (.*)$/.exec(line);
    if (match) {
      errors.push({ file: match[1], code: match[2], message: match[3] });
    } else if (line.startsWith(' ') && errors.length > 0) {
      errors[errors.length - 1].message += `\n${line}`;
    }
  }
  return errors;
}

/**
 * Keeps the errors in the packed packages and the generated entry files. Errors inside a packed
 * package are reported relative to that package, so the output doesn't depend on the store layout.
 *
 * @param {TypeScriptError[]} errors
 * @param {string[]} packageNames
 * @param {string} tempDir Stripped from messages.
 * @returns {TypeScriptError[]}
 */
function getOwnErrors(errors, packageNames, tempDir) {
  return errors.flatMap((error) => {
    const message = error.message.replaceAll(`${tempDir}/`, '');
    const index = error.file.lastIndexOf('node_modules/');
    if (index === -1) {
      return [{ ...error, message }];
    }
    const modulePath = error.file.slice(index + 'node_modules/'.length);
    const owner = packageNames.find((name) => modulePath.startsWith(`${name}/`));
    // Errors in third-party declarations are not ours to fix.
    return owner ? [{ ...error, file: modulePath, message }] : [];
  });
}

/**
 * The TypeScript 7 CLI of the workspace. `findTscPair` falls back to `tsc` from `PATH` and takes the
 * workspace's `tsc` as native without checking, so the version decides.
 *
 * @param {string} workspaceRoot
 * @returns {Promise<string>}
 */
async function findNativeTsc(workspaceRoot) {
  const { native, js } = await findTscPair(workspaceRoot);
  const tsc = native ?? js;
  const { stdout } = await $`${tsc} --version`;
  if (!/^Version 7\./.test(stdout.trim())) {
    throw new Error(
      `validate-built-types needs TypeScript 7, but ${tsc} is ${stdout.trim()}. Install TypeScript 7 at the workspace root, as "typescript@^7" or under an alias such as "@typescript/native".`,
    );
  }
  return tsc;
}

/**
 * @param {string} tarball
 * @returns {Promise<PackageJson>}
 */
async function readPackedManifest(tarball) {
  const { stdout } = await $`tar -xzOf ${tarball} package/package.json`;
  return JSON.parse(stdout);
}

/**
 * Installs the packed public packages into a fresh project, the way a consumer would, and
 * type-checks an import of every typed entry point with `skipLibCheck` off.
 *
 * @param {Object} options
 * @param {string} options.workspaceRoot
 * @param {string} options.tempDir An empty directory outside the workspace.
 * @returns {Promise<{ errors: TypeScriptError[], entryPointCount: number, packageCount: number }>}
 */
async function validateBuiltTypes({ workspaceRoot, tempDir }) {
  const packages = await getWorkspacePackages({ cwd: workspaceRoot, publicOnly: true });
  if (packages.length === 0) {
    throw new Error('No public packages found.');
  }
  const tarballDir = path.join(tempDir, 'tarballs');
  const projectDir = path.join(tempDir, 'project');
  await Promise.all([
    fs.mkdir(tarballDir, { recursive: true }),
    fs.mkdir(projectDir, { recursive: true }),
  ]);

  // Packed like @mui/internal-benchmark's `packWorkspace`, so each tarball is what `pnpm publish`
  // would upload.
  const packed = await mapAsync(
    packages,
    async (pkg) => {
      const tarball = path.join(tarballDir, `${toFileStem(pkg.name)}.tgz`);
      await $({ cwd: pkg.path })`pnpm pack --out ${tarball}`;
      return { tarball, manifest: await readPackedManifest(tarball), dir: pkg.path };
    },
    { concurrency: os.availableParallelism() },
  );

  /** @type {Record<string, string>} */
  const tarballs = Object.fromEntries(
    packed.map(({ manifest, tarball }) => [manifest.name, `file:${tarball}`]),
  );
  const packageNames = Object.keys(tarballs);
  // Consumers provide every peer, optional ones included, at a version in range of every package.
  // The versions the workspace installed for its packages come first: they are fixed by the
  // lockfile, so a new upstream release can't change the outcome until the workspace updates.
  const declaredPeers = await Promise.all(
    packed.flatMap(({ manifest, dir }) =>
      Object.entries(manifest.peerDependencies ?? {})
        .filter(([name, range]) => range && !tarballs[name])
        .map(async ([name, range]) => {
          const installed = await readPackageJson(path.join(dir, 'node_modules', name)).catch(
            () => undefined,
          );
          return {
            name,
            range: /** @type {string} */ (range),
            version: installed?.version,
            // An aliased install, such as `typescript: npm:@typescript/typescript6@6.0.2`.
            spec:
              installed?.name === name
                ? installed.version
                : `npm:${installed?.name}@${installed?.version}`,
          };
        }),
    ),
  );
  /** @type {Record<string, string>} */
  const peerRanges = {};
  for (const { name, range } of declaredPeers) {
    peerRanges[name] = peerRanges[name] ? intersectRanges(name, peerRanges[name], range) : range;
  }
  /** @type {Record<string, string>} */
  const peers = {};
  for (const [name, range] of Object.entries(peerRanges)) {
    peers[name] =
      declaredPeers.find(
        (peer) => peer.name === name && peer.version && semver.satisfies(peer.version, range),
      )?.spec ?? range;
  }
  // Installed as in any project that uses Node packages, but not made ambient: a program only loads
  // Node types when declarations reference them, so they don't reach sources that shouldn't see them.
  peers['@types/node'] ??= await readPackageJson(
    path.join(workspaceRoot, 'node_modules', '@types/node'),
  ).then(
    (packageJson) => packageJson.version ?? '*',
    () => '*',
  );

  // One program per entry point, as a consumer may import just that one. Module augmentations are
  // global to a program: one loaded by another entry point would hide a missing one in this one.
  const checks = packed.flatMap(({ manifest }) => {
    const stem = toFileStem(/** @type {string} */ (manifest.name));
    return Array.from(getTypedEntryPoints(manifest, CONDITIONS).keys(), (specifier, index) => ({
      file: path.join('checks', stem, `${index}.mts`),
      specifier,
    }));
  });
  const entryPointCount = checks.length;
  if (entryPointCount === 0) {
    throw new Error(
      `No entry points with types found in ${packed.length} packages. Build the packages first.`,
    );
  }

  await writePackageJson(projectDir, { private: true, dependencies: { ...peers, ...tarballs } });
  // Every package and peer is a dependency of the project, so a package that looked them up from
  // the project's node_modules would resolve what it never declared. With hoisting off and the
  // virtual store outside the project, it only finds the dependencies pnpm linked for it.
  await fs.writeFile(
    path.join(projectDir, 'pnpm-workspace.yaml'),
    stringify({
      virtualStoreDir: '../virtual-store',
      enableGlobalVirtualStore: false,
      hoistPattern: [],
      publicHoistPattern: [],
      autoInstallPeers: false,
      strictPeerDependencies: false,
      blockExoticSubdeps: false,
      ignoreScripts: true,
      overrides: tarballs,
    }),
  );
  await $({ cwd: projectDir })`pnpm install --lockfile=false --prefer-offline`;

  const compilerOptions = {
    strict: true,
    skipLibCheck: false,
    noEmit: true,
    types: [],
    lib: ['esnext', 'dom', 'dom.iterable'],
    jsx: 'react-jsx',
    module: 'nodenext',
  };
  const tsc = await findNativeTsc(workspaceRoot);
  const realTempDir = await fs.realpath(tempDir);
  const ownErrors = await mapAsync(
    checks,
    async ({ file, specifier }) => {
      const tsconfigFile = `${file}.json`;
      await fs.mkdir(path.join(projectDir, path.dirname(file)), { recursive: true });
      await Promise.all([
        fs.writeFile(path.join(projectDir, file), createEntryFile(specifier)),
        fs.writeFile(
          path.join(projectDir, tsconfigFile),
          `${JSON.stringify({ compilerOptions, files: [path.basename(file)] }, null, 2)}\n`,
        ),
      ]);
      const result = await $({
        cwd: projectDir,
        reject: false,
      })`${tsc} -p ${tsconfigFile} --pretty false --singleThreaded`;
      const fileErrors = parseTypeScriptErrors(result.stdout);
      // Errors in third-party declarations also fail tsc, but a failure without any error in a
      // file means tsc didn't check the program at all.
      if (result.failed && fileErrors.length === 0) {
        throw new Error(
          `TypeScript failed to check ${tsconfigFile}:\n${result.stdout || result.stderr || result.message}`,
        );
      }
      return getOwnErrors(fileErrors, packageNames, realTempDir);
    },
    // Many small programs keep every logical CPU busy with one single-threaded tsc each, at about
    // 500 MB per program. Multi-threaded tsc at a quarter of the concurrency took 1.7x as long on
    // MUI X's 497 entry points.
    { concurrency: os.availableParallelism() },
  );

  return {
    errors: uniqBy(ownErrors.flat(), (error) => `${error.file}\0${error.code}\0${error.message}`),
    entryPointCount,
    packageCount: packed.length,
  };
}

/**
 * @typedef {Object} Args
 * @property {boolean} keep
 * @property {string[]} [expectError]
 */

export default /** @type {import('yargs').CommandModule<{}, Args>} */ ({
  command: 'validate-built-types',
  describe:
    'Install the packed public packages into a fresh project and type-check every entry point that has types, as a consumer would. Run after building.',
  builder: (yargs) =>
    yargs
      .option('keep', {
        type: 'boolean',
        default: false,
        description: 'Keep the consumer project for inspection.',
      })
      .option('expect-error', {
        type: 'string',
        array: true,
        default: [],
        description:
          'A path in a package, such as `@scope/pkg/subdir`, whose declarations are known to fail. Errors in files under it are not reported, and the check fails once there are none. Repeatable.',
      }),
  handler: async ({ keep, expectError = [] }) => {
    const workspaceRoot = await findWorkspaceDir(process.cwd());
    if (!workspaceRoot) {
      throw new Error('Workspace directory not found');
    }
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'code-infra-built-types-'));
    let failed = false;
    try {
      const { errors, entryPointCount, packageCount } = await validateBuiltTypes({
        workspaceRoot,
        tempDir,
      });
      // Errors are matched by the file they are in rather than by entry point: declarations can
      // fail only next to another entry point's, such as conflicting module augmentations.
      const expectedPaths = expectError.map((expected) => expected.replace(/\/+$/, ''));
      const isUnder = (/** @type {string} */ file, /** @type {string} */ prefix) =>
        file === prefix || file.startsWith(`${prefix}/`);
      const unexpectedErrors = errors.filter(
        (error) => !expectedPaths.some((prefix) => isUnder(error.file, prefix)),
      );
      for (const expected of expectedPaths) {
        const count = errors.filter((error) => isUnder(error.file, expected)).length;
        if (count > 0) {
          console.log(`Ignoring ${count} expected type errors in ${expected}.`);
        } else {
          failed = true;
          console.error(`❌ No type errors in ${expected}: remove it from --expect-error.`);
        }
      }
      if (unexpectedErrors.length > 0) {
        failed = true;
        console.error(
          `❌ Found ${unexpectedErrors.length} type errors in ${entryPointCount} entry points of ${packageCount} packages.\n`,
        );
        for (const error of unexpectedErrors) {
          console.error(`${error.file}: ${error.code} ${error.message}`);
        }
      }
      if (failed) {
        process.exitCode = 1;
      } else {
        console.log(
          `✅ ${entryPointCount} entry points of ${packageCount} packages type-check for consumers.`,
        );
      }
    } finally {
      if (keep || failed) {
        console.error(`\nConsumer project: ${path.join(tempDir, 'project')}`);
      } else {
        await fs.rm(tempDir, { recursive: true, force: true });
      }
    }
  },
});
