import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const CONFIG_FILE = 'docs-kit.config.mjs';

interface ConfigDefaults {
  root: string;
  prehighlightCodeBlockCount: number;
}

export interface DocsConfig extends Partial<ConfigDefaults> {
  titleSuffix?: string;
}

export type NormalizedConfig = DocsConfig & ConfigDefaults & { configFile: string };

export function normalizeConfig(options: DocsConfig, root = process.cwd()): NormalizedConfig {
  return {
    prehighlightCodeBlockCount: 2,
    ...options,
    root,
    configFile: path.join(root, CONFIG_FILE),
  };
}

export async function loadConfig(root: string) {
  const file = path.join(root, CONFIG_FILE);
  const options: { default: DocsConfig } = await import(pathToFileURL(file).href);

  return normalizeConfig(options.default, root);
}
