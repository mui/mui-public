import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ESTree, Visitor } from 'rolldown/utils';
import type { JsonValue } from './demo/exportDemo.js';
import type { ReferenceConfig } from './reference/referenceTypes.js';

export const CONFIG_FILE = 'docs-kit.config.mjs';

interface ConfigDefaults {
  root: string;
  repoRoot: string;
  generatedDir: string;
  include: string[];
  prehighlightDemoCount: number;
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
  titleSuffix?: string;
  types?: ReferenceConfig;
  pageIndexes?: Record<string, string>;
  pageUrl?: (file: string) => string;
  slugifyHeading?: (title: string, parents: string[]) => string;
}

export type NormalizedConfig = DocsConfig & ConfigDefaults & { configFile: string };

export function normalizeConfig(options: DocsConfig, root = process.cwd()): NormalizedConfig {
  return {
    prehighlightDemoCount: 2,
    prehighlightCodeBlockCount: 2,
    include: ['src/app/**/page.mdx'],
    ...options,
    root,
    repoRoot: path.resolve(root, options.repoRoot ?? '..'),
    configFile: path.join(root, CONFIG_FILE),
    generatedDir: path.resolve(root, options.generatedDir ?? '.docs-kit'),
  };
}

export async function loadConfig(root: string) {
  const file = path.join(root, CONFIG_FILE);
  const options: { default: DocsConfig } = await import(pathToFileURL(file).href);

  return normalizeConfig(options.default, root);
}
