import { readFile } from 'node:fs/promises';
import type { Root } from 'mdast';
import { convertPathToPattern, globby } from 'globby';
import { parsePage } from '../mdx/parsePage.js';
import type { ReferenceInput } from '../reference/referenceTypes.js';
import { headingTree, pageUrl, slugify } from '../search/generateSitemap.js';
import { normalizeConfig } from '../docsConfig.js';
import type { DocsConfig, NormalizedConfig } from '../docsConfig.js';

export interface SourcePage {
  file: string;
  source: string;
  tree: Root;
  url: string;
  references: ReferenceInput[];
}

const routeGroup = /(^|\/)\([^/()|]+\)(?=\/|$)/g;

export async function readPages(
  config: NormalizedConfig,
  cache = new Map<string, SourcePage>(),
  changed?: Set<string>,
): Promise<SourcePage[]> {
  const patterns = config.include.map((pattern) =>
    pattern.replace(routeGroup, convertPathToPattern),
  );

  const files = await globby(patterns, { cwd: config.root, absolute: true });

  return Promise.all(
    files.sort().map(async (file) => {
      const cached = cache.get(file);

      if (cached && !changed?.has(file)) {
        return cached;
      }

      const source = await readFile(file, 'utf8');
      const tree = parsePage(source, file);
      const url = config.pageUrl?.(file) ?? pageUrl(config.root, file);
      const { references } = headingTree(tree, url, config.slugifyHeading ?? slugify);

      const page = {
        file,
        source,
        tree,
        url,
        references: references.map((ref) => ({
          ...ref,
          url,
          file,
          anchor: ref.heading?.url.split('#')[1],
        })),
      };

      cache.set(file, page);

      return page;
    }),
  );
}

export async function preparePages(options: DocsConfig) {
  const { createTypeGenerator } = await import('../reference/createTypeGenerator.js');
  const config = normalizeConfig(options, options.root);
  const pages = await readPages(config);

  const types = createTypeGenerator({
    root: config.root,
    types: config.types ?? {},
    references: pages.flatMap((page) => page.references),
  });

  const { modules } = await types.generate();

  return { pages, snapshots: new Map(Object.entries(modules)) };
}
