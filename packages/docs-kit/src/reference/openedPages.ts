import { statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getTypesPath } from './snapshotKeys.js';

function getMarker(generatedDir: string, of: string) {
  return getTypesPath(join(generatedDir, '.cache/opened'), of);
}

// Next.js caches loader output, so only rendering shows a repeat visit. The module can also load in
// a browser, where `node:fs` doesn't exist.
export function trackOpened(generatedDir: string, of: string, parts: string) {
  const marker = getMarker(generatedDir, of);

  return `const fs = globalThis.process?.getBuiltinModule?.('node:fs');
const parts = ${parts};

export default {
  get parts() {
    fs?.mkdirSync(${JSON.stringify(dirname(marker))}, { recursive: true });
    fs?.writeFileSync(${JSON.stringify(marker)}, '{}');

    return parts;
  },
};`;
}

export function getOpenedAt(generatedDir: string, of: string) {
  return statSync(getMarker(generatedDir, of), { throwIfNoEntry: false })?.mtimeMs ?? 0;
}
