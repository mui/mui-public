import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const CONFIG_FILE = 'docs-kit.config.mjs';

interface ConfigDefaults {
  /** Directory containing docs-kit.config.mjs. Remark resolves it before loading the file. */
  root: string;

  /** Number of code blocks to highlight at compile time per page. Defaults to 2. Use 0 to defer all. */
  prehighlightCodeBlockCount: number;
}

export interface DocsConfig extends Partial<ConfigDefaults> {
  /** Text appended to titles inferred from the first H1. Explicit metadata titles take precedence. */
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
