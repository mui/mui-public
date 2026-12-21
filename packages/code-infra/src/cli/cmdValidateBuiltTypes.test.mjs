import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

import { makeTempDir, writePackage } from '../utils/testUtils.mjs';

const run = promisify(execFile);
const CLI_PATH = fileURLToPath(new URL('../../bin/code-infra.mjs', import.meta.url));
// TypeScript 7, as code-infra installs it.
const NATIVE_TYPESCRIPT = fileURLToPath(
  new URL('../../node_modules/@typescript/native', import.meta.url),
);

/**
 * An empty workspace with its packages under `packages/`.
 */
async function createRoot() {
  const root = await makeTempDir();
  await writePackage(root, '.', {
    private: true,
    devDependencies: { '@typescript/native': 'npm:typescript@^7.0.0' },
  });
  await fs.mkdir(path.join(root, 'node_modules/@typescript'), { recursive: true });
  await fs.symlink(
    await fs.realpath(NATIVE_TYPESCRIPT),
    path.join(root, 'node_modules/@typescript/native'),
  );
  await fs.writeFile(path.join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
  return root;
}

/**
 * A workspace where `@test/b`'s types import `@test/a`.
 *
 * @param {{ declareA: boolean }} options
 */
async function createWorkspace({ declareA }) {
  const root = await createRoot();
  /**
   * @param {string} name
   * @param {string} types
   * @param {Record<string, string>} [dependencies]
   */
  const writeTypedPackage = async (name, types, dependencies) => {
    const pkgDir = await writePackage(root, `packages/${name}`, {
      name: `@test/${name}`,
      version: '1.0.0',
      dependencies,
      exports: { '.': { types: './index.d.ts', default: './index.js' } },
      files: ['index.d.ts', 'index.js'],
    });
    await fs.writeFile(path.join(pkgDir, 'index.d.ts'), types);
    await fs.writeFile(path.join(pkgDir, 'index.js'), 'export {};\n');
  };
  await writeTypedPackage('a', 'export type A = string;\n');
  await writeTypedPackage(
    'b',
    "import type { A } from '@test/a';\nexport type B = A;\n",
    declareA ? { '@test/a': 'workspace:*' } : undefined,
  );
  return root;
}

/**
 * Runs `validate-built-types` in `root`.
 *
 * @param {string} root
 * @param {string[]} args
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
function validate(root, ...args) {
  return run(process.execPath, [CLI_PATH, 'validate-built-types', ...args], {
    cwd: root,
  }).then(
    ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
    (/** @type {{ code: number, stdout: string, stderr: string }} */ error) => error,
  );
}

describe('validate-built-types', { timeout: 120_000 }, () => {
  it('passes when every package declares what its types import', async () => {
    const root = await createWorkspace({ declareA: true });

    const result = await validate(root);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('✅ 2 entry points of 2 packages type-check for consumers.');
  });

  it('reports a package its types import without declaring it, even when the consumer installed it', async () => {
    const root = await createWorkspace({ declareA: false });

    const result = await validate(root);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      "@test/b/index.d.ts: TS2307 Cannot find module '@test/a' or its corresponding type declarations.",
    );
  });

  it('ignores the errors in a path expected to fail', async () => {
    const root = await createWorkspace({ declareA: false });

    const result = await validate(root, '--expect-error', '@test/b/');

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Ignoring 1 expected type errors in @test/b.');
    expect(result.stdout).toContain('✅ 2 entry points of 2 packages type-check for consumers.');
  });

  it('fails when a path expected to fail has no type errors', async () => {
    const root = await createWorkspace({ declareA: true });

    const result = await validate(root, '--expect-error', '@test/b');

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('❌ No type errors in @test/b: remove it from --expect-error.');
  });

  it('fails when no version of a shared peer satisfies every package', async () => {
    const root = await createRoot();
    await Promise.all(
      [
        ['d', '^18.0.0'],
        ['e', '^22.0.0'],
      ].map(([name, range]) =>
        writePackage(root, `packages/${name}`, {
          name: `@test/${name}`,
          version: '1.0.0',
          peerDependencies: { '@types/node': range },
        }),
      ),
    );

    const result = await validate(root);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      'No version of "@types/node" satisfies every peer range: "^18.0.0" and "^22.0.0".',
    );
  });

  it('leaves out entry points that only have types, which nothing imports', async () => {
    const root = await createRoot();
    const pkgDir = await writePackage(root, 'packages/c', {
      name: '@test/c',
      version: '1.0.0',
      exports: {
        '.': { types: './index.d.ts', default: './index.js' },
        './env': { types: './env.d.ts' },
      },
      files: ['index.d.ts', 'index.js', 'env.d.ts'],
    });
    await fs.writeFile(
      path.join(pkgDir, 'index.d.ts'),
      '/// <reference types="node" />\nexport declare const cwd: typeof process.cwd;\n',
    );
    await fs.writeFile(path.join(pkgDir, 'index.js'), 'export {};\n');
    // Conflicts with Node's `process`, like code-infra's build-env.
    await fs.writeFile(
      path.join(pkgDir, 'env.d.ts'),
      'export {};\ndeclare global {\n  const process: { env: {} };\n}\n',
    );

    const result = await validate(root);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('✅ 1 entry points of 1 packages type-check for consumers.');
  });

  describe('--isolate', () => {
    /**
     * A package whose root entry point loads an augmentation that its `models` entry point relies
     * on without loading it.
     */
    async function createAugmentedWorkspace() {
      const root = await createRoot();
      const pkgDir = await writePackage(root, 'packages/f', {
        name: '@test/f',
        version: '1.0.0',
        type: 'module',
        exports: {
          '.': { types: './index.d.ts', default: './index.js' },
          './models': { types: './models.d.ts', default: './models.js' },
        },
        files: ['*.d.ts', '*.js'],
      });
      await Promise.all([
        fs.writeFile(path.join(pkgDir, 'registry.d.ts'), 'export interface Registry {}\n'),
        fs.writeFile(
          path.join(pkgDir, 'augmentation.d.ts'),
          "export {};\ndeclare module './registry.js' {\n  interface Registry {\n    extra: string;\n  }\n}\n",
        ),
        fs.writeFile(
          path.join(pkgDir, 'index.d.ts'),
          "import './augmentation.js';\nexport type { Registry } from './registry.js';\n",
        ),
        fs.writeFile(
          path.join(pkgDir, 'models.d.ts'),
          "import type { Registry } from './registry.js';\nexport type Extra = Registry['extra'];\n",
        ),
        fs.writeFile(path.join(pkgDir, 'index.js'), 'export {};\n'),
        fs.writeFile(path.join(pkgDir, 'models.js'), 'export {};\n'),
      ]);
      return root;
    }

    it('misses an augmentation another entry point loads when the package shares one program', async () => {
      const root = await createAugmentedWorkspace();

      const result = await validate(root);

      expect(result.code).toBe(0);
      expect(result.stdout).toContain('✅ 2 entry points of 1 packages type-check for consumers.');
    });

    it('reports an augmentation an isolated entry point relies on without loading it', async () => {
      const root = await createAugmentedWorkspace();

      const result = await validate(root, '--isolate', '@test/f/*');

      expect(result.code).toBe(1);
      expect(result.stdout).toContain('Checked 1 entry points on their own.');
      expect(result.stderr).toContain(
        `@test/f/models.d.ts: TS2339 Property 'extra' does not exist on type 'Registry'.`,
      );
    });

    it('fails when a glob matches no entry point', async () => {
      const root = await createWorkspace({ declareA: true });

      const result = await validate(root, '--isolate', '@test/missing/*');

      expect(result.code).toBe(1);
      expect(result.stderr).toContain(
        '❌ No entry point matches @test/missing/*: remove it from --isolate.',
      );
    });
  });
});
