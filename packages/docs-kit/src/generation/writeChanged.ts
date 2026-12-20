import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export async function writeChanged(file: string, content: string) {
  try {
    if ((await readFile(file, 'utf8')) === content) {
      return;
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw error;
    }
  }

  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}`;

  try {
    await writeFile(tmp, content);
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}
