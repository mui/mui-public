import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ESTree, Visitor } from 'rolldown/utils';
import type { JsonValue } from './demo/exportDemo.js';

export const CONFIG_FILE = 'docs-kit.config.mjs';

interface ConfigDefaults {
  /** Directory containing docs-kit.config.mjs. Remark resolves it before loading the file. */
  root: string;

  repoRoot: string;
  prehighlightDemoCount: number;

  /** Number of code blocks to highlight at compile time per page. Defaults to 2. Use 0 to defer all. */
  prehighlightCodeBlockCount: number;
}

export interface VariantConfig {
  label?: string;
  getMetadata?: (
    programs: readonly ESTree.Program[],
    visitor: typeof Visitor,
  ) => Record<string, JsonValue>;
}

export interface DocsConfig extends Partial<ConfigDefaults> {
  variants?: Record<string, VariantConfig>;

  /** Text appended to titles inferred from the first H1. Explicit metadata titles take precedence. */
  titleSuffix?: string;
}

export type NormalizedConfig = DocsConfig & ConfigDefaults & { configFile: string };

export function normalizeConfig(options: DocsConfig, root = process.cwd()): NormalizedConfig {
  return {
    prehighlightDemoCount: 2,
    prehighlightCodeBlockCount: 2,
    ...options,
    root,
    repoRoot: path.resolve(root, options.repoRoot ?? '..'),
    configFile: path.join(root, CONFIG_FILE),
  };
}

export async function loadConfig(root: string) {
  const file = path.join(root, CONFIG_FILE);
  const options: { default: DocsConfig } = await import(pathToFileURL(file).href);

  return normalizeConfig(options.default, root);
}
