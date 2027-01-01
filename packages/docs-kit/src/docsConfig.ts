import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ESTree, Visitor } from 'rolldown/utils';
import type { JsonValue } from './demo/exportDemo.js';
import type * as ImportConfig from './importConfig.js';
import type { GetHeadingId } from './mdx/headingSlug.js';
import type { ReferenceConfig } from './reference/referenceTypes.js';

export const CONFIG_FILE = 'docs-kit.config.mjs';

const requireModule = createRequire(import.meta.url);

interface ConfigDefaults {
  /**
   * Directory containing docs-kit.config.mjs. Next.js loaders fall back to
   * outputFileTracingRoot, then turbopack.root, then the working directory.
   */
  root: string;

  /** Base for demo and source file paths. Defaults to the parent of the docs root. */
  repoRoot: string;

  /** Directory for generated files, relative to the docs root. Defaults to .docs-kit. */
  generatedDir: string;

  /** Directory for the committed API data, relative to the docs root. Defaults to reference. */
  referenceDir: string;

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

  /** TypeScript project and display settings for API references. */
  types?: ReferenceConfig;

  /**
   * Set a heading's ID on the page and in search. Return undefined for the default.
   * Repeated IDs get a numeric suffix.
   */
  getHeadingId?: GetHeadingId;

  /** Pages to index, in order. */
  pages?: readonly {
    /** MDX file relative to root. Omit it for a URL without an MDX page, such as /llms.txt. */
    file?: string;
    url: string;
    /** Search title. Defaults to metadata.title, then the first H1, then the URL. */
    title?: string;
    /** Search group, such as the navigation section that lists the page. */
    group?: string;
  }[];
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
    generatedDir: path.resolve(root, options.generatedDir ?? '.docs-kit'),
    referenceDir: path.resolve(root, options.referenceDir ?? 'reference'),
  };
}

async function readConfig(file: string): Promise<{ default: DocsConfig }> {
  if (!process.env.TURBOPACK) {
    return requireModule(file);
  }

  // A static import would let webpack scan the computed import() and warn on every build.
  const helper = fileURLToPath(new URL('./importConfig.ts', import.meta.url));
  const { importConfig }: typeof ImportConfig = requireModule(helper);

  return importConfig(file);
}

export async function loadConfig(root: string) {
  const options = await readConfig(path.join(root, CONFIG_FILE));

  return normalizeConfig(options.default, root);
}
