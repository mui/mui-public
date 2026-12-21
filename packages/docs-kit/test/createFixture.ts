import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished } from 'vitest';

export async function createFixture(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));

  await Promise.all(
    Object.entries(files).map(async ([file, source]) => {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await writeFile(join(root, file), source);
    }),
  );

  return root;
}
