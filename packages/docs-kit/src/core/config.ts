import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Root } from 'mdast';
import type { ESTree, Visitor } from 'rolldown/utils';
import type { PluggableList } from 'unified';
import type { JsonValue } from '../demo/exportDemo.js';
import type { MarkdownSerializer } from '../mdx/markdown.js';
import type { ReferenceConfig, ReferenceInput } from '../reference/types.js';
import type { writeChanged } from './writeChanged.js';

export const CONFIG_FILE = 'docs-kit.config.mjs';

export interface SourcePage {
  file: string;
  source: string;
  tree: Root;
  url: string;
  references: ReferenceInput[];
}

interface MarkdownPage extends SourcePage {
  title: string;
  subtitle: string;
  description: string;
  markdown: string;
}

interface ConfigDefaults {
  root: string;
  repoRoot: string;
  generatedDir: string;
  include: string[];
  eagerDemos: number;
  eagerCodeBlocks: number;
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
  serializers?: Record<string, MarkdownSerializer>;
  markdownPlugins?: (context: { file: string; pages: SourcePage[] }) => PluggableList;
  markdown?: (context: {
    pages: MarkdownPage[];
    writeChanged: typeof writeChanged;
  }) => void | Promise<void>;
}

export type NormalizedConfig = DocsConfig & ConfigDefaults & { configFile: string };

export function normalizeConfig(options: DocsConfig, root = process.cwd()): NormalizedConfig {
  return {
    eagerDemos: 2,
    eagerCodeBlocks: 2,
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
