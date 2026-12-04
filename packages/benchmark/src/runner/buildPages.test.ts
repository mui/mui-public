import * as path from 'node:path';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { makeTempDir } from '../utils/testUtils';
import { buildRefPages, restoreWorkspace } from './buildPages';
import { prepareOutputDir } from './outputDir';
import { WORKTREE_REF } from './refs';

it('discards an orphaned backup when the workspace has no lockfile', async () => {
  const repoRoot = await makeTempDir();
  const harnessDir = path.join(repoRoot, 'harness');
  const outputDir = await prepareOutputDir(harnessDir);
  const modulesDir = path.join(harnessDir, 'node_modules');
  await mkdir(modulesDir);
  await Promise.all([
    symlink(
      path.resolve(import.meta.dirname, '../../node_modules/vite'),
      path.join(modulesDir, 'vite'),
      'junction',
    ),
    writeFile(path.join(harnessDir, 'index.html'), '<!doctype html><title>Benchmark</title>'),
    writeFile(path.join(repoRoot, 'package.json'), '{"private":true}'),
    writeFile(path.join(repoRoot, 'pnpm-workspace.yaml'), 'packages: []\nlockfile: false\n'),
    // Cleanup was interrupted after removing the manifest backup.
    writeFile(path.join(outputDir, 'pnpm-lock.yaml.orig'), "lockfileVersion: '9.0'\n"),
  ]);

  await buildRefPages({
    repoRoot,
    harnessDir,
    outputDir,
    outDir: path.join(outputDir, 'build'),
    ref: WORKTREE_REF,
    packages: [],
    benchFiles: [],
  });
  await restoreWorkspace(repoRoot, outputDir);

  await expect(readFile(path.join(repoRoot, 'pnpm-lock.yaml'), 'utf8')).rejects.toMatchObject({
    code: 'ENOENT',
  });
});
