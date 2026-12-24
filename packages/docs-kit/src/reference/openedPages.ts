import { statSync } from 'node:fs';
import { join } from 'node:path';
import { writeChanged } from '../generation/writeChanged.js';
import { getTypesPath } from './snapshotKeys.js';

function getMarker(generatedDir: string, of: string) {
  return getTypesPath(join(generatedDir, '.cache/opened'), of);
}

/** Dates the first time a dev session compiles a page with this module, not later updates. */
export function markOpened(generatedDir: string, of: string, session: string) {
  return writeChanged(getMarker(generatedDir, of), JSON.stringify(session));
}

export function getOpenedAt(generatedDir: string, of: string) {
  return statSync(getMarker(generatedDir, of), { throwIfNoEntry: false })?.mtimeMs ?? 0;
}
