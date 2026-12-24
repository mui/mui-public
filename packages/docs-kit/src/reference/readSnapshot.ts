import { readFileSync } from 'node:fs';
import { writeChanged } from '../generation/writeChanged.js';
import { getTypesPath, TYPES_VERSION } from './snapshotKeys.js';
import type { ReferenceSnapshot } from './referenceTypes.js';

export function readSnapshot(file: string): ReferenceSnapshot {
  try {
    const snapshot: ReferenceSnapshot = JSON.parse(readFileSync(file, 'utf8'));

    if (snapshot.version === TYPES_VERSION) {
      return snapshot;
    }
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      throw error;
    }
  }

  throw new Error(`Missing or outdated ${file}. Run "docs-kit generate --mode types".`);
}

export function writeSnapshot(outputDir: string, of: string, snapshot: ReferenceSnapshot) {
  return writeChanged(getTypesPath(outputDir, of), `${JSON.stringify(snapshot)}\n`);
}
