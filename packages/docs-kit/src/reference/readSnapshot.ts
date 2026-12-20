import { readFileSync } from 'node:fs';
import { TYPES_VERSION } from './snapshotKeys.js';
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
