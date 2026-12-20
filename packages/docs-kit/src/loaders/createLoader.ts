import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CONFIG_FILE, normalizeConfig } from '../core/config.js';
import type { DocsConfig, NormalizedConfig } from '../core/config.js';

export interface DocsLoader {
  resourcePath: string;
  resourceQuery: string;
  getResolve(
    options: Record<string, never>,
  ): (directory: string, request: string) => Promise<string | false>;
  cacheable(): void;
  getOptions(): { root?: string };
  addDependency(file: string): void;
  addMissingDependency(file: string): void;
}

export function createLoader(
  compile: (
    loader: DocsLoader,
    config: NormalizedConfig,
    source: string,
  ) => string | Promise<string>,
) {
  return async function loader(this: DocsLoader, source: string) {
    this.cacheable();
    const { root = process.cwd() } = this.getOptions();
    const configFile = path.join(root, CONFIG_FILE);
    this.addDependency(configFile);

    const options: { default: DocsConfig } = await import(pathToFileURL(configFile).href);

    return compile(this, normalizeConfig(options.default, root), source);
  };
}
