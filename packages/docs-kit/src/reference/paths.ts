import { join } from 'node:path';

export const TYPES_VERSION = 1;
export const ADDITIONAL_PART = '$additional';

export function validateModuleName(of: string) {
  if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/.test(of)) {
    throw new Error(`Invalid reference module "${of}". Use a bare package specifier.`);
  }
}

export function getTypesPath(outputDir: string, of: string) {
  validateModuleName(of);

  return join(outputDir, `${of}.json`);
}

export function referenceKey(name?: string, part?: string) {
  return [name, part].filter(Boolean).join('.') || 'default';
}
