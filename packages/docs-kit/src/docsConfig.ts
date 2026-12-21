import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ESTree, Visitor } from 'rolldown/utils';
import type { JsonValue } from './demo/exportDemo.js';

export const CONFIG_FILE = 'docs-kit.config.mjs';

interface ConfigDefaults {
  /**
   * Directory containing docs-kit.config.mjs. Next.js loaders fall back to
   * outputFileTracingRoot, then turbopack.root, then the working directory.
   */
  root: string;

  /** Base for demo and source file paths. Defaults to the parent of the docs root. */
  repoRoot: string;

  /** Prehighlight the first N demos per page. Defaults to 2. A demo's eager prop overrides this. */
  prehighlightDemoCount: number;

  /** Number of code blocks to highlight at compile time per page. Defaults to 2. Use 0 to defer all. */
  prehighlightCodeBlockCount: number;
}

export interface VariantConfig {
  /** Display name for this variant. Defaults to its key in the demo module. */
  label?: string;

  /** Derive JSON metadata from the variant's parsed JS and TS files using Rolldown's visitor. */
  getMetadata?: (
    programs: readonly ESTree.Program[],
    visitor: typeof Visitor,
  ) => Record<string, JsonValue>;
}

export interface DocsConfig extends Partial<ConfigDefaults> {
  /** Shared settings keyed by variant name in the demo module. */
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
