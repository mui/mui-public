import path from 'node:path';
import type { Root } from 'mdast';
import type { PluggableList } from 'unified';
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
  components: string;
  eagerDemos: number;
  eagerCodeBlocks: number;
  variants: Record<string, { name: string; label: string; markdownFirstFile?: string }>;
}

export interface DocsConfig extends Partial<ConfigDefaults> {
  titleSuffix?: string;
  types?: ReferenceConfig;
  pageIndexes?: Record<string, string>;
  sharedDemoFileName?: (file: string, localFiles: ReadonlySet<string>) => string | undefined;
  pageUrl?: (file: string) => string;
  slugifyHeading?: (title: string, parents: string[]) => string;
  remarkPlugins?: PluggableList;
  rehypePlugins?: PluggableList;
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
    components: 'src/mdx-components.tsx',
    variants: {
      'css-modules': { name: 'CssModules', label: 'CSS Modules' },
      tailwind: { name: 'Tailwind', label: 'Tailwind CSS' },
    },
    ...options,
    root,
    repoRoot: path.resolve(root, options.repoRoot ?? '..'),
    configFile: path.join(root, CONFIG_FILE),
    generatedDir: path.resolve(root, options.generatedDir ?? '.docs-kit'),
  };
}
