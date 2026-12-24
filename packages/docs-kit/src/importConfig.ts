import { pathToFileURL } from 'node:url';
import type { DocsConfig } from './docsConfig.js';

export function importConfig(file: string): Promise<{ default: DocsConfig }> {
  return import(pathToFileURL(file).href);
}
