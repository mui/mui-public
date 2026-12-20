import { readdir } from 'node:fs/promises';
import path from 'node:path';

export const demoExtensions = ['ts', 'tsx', 'js', 'jsx', 'mts', 'mjs'];

const indexNames = demoExtensions.map((extension) => `index.${extension}`);

export async function findDemoIndex(directory: string) {
  const entries = await readdir(directory, { withFileTypes: true });

  const index = indexNames.find((name) =>
    entries.some((entry) => entry.name === name && !entry.isDirectory()),
  );

  if (!index) {
    throw new Error(`${directory}: Expected a demo index (${indexNames.join(', ')})`);
  }

  return path.join(directory, index);
}
