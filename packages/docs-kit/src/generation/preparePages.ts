import type { Root } from 'mdast';
import { normalizeConfig } from '../docsConfig.js';
import type { DocsConfig } from '../docsConfig.js';
import { readReferences } from '../reference/referenceFiles.js';
import { readPages } from '../search/generateSearch.js';

export interface PreparedPage {
  file: string;
  url: string;
  source: string;
  tree: Root;
}

export async function preparePages(options: DocsConfig) {
  const config = normalizeConfig(options, options.root);
  const sources = await readPages(config);

  const { modules } = await readReferences(
    config.referenceDir,
    sources.flatMap((source) => source.references),
  );

  const pages = sources.flatMap(({ file, source, tree, page }): PreparedPage[] =>
    file ? [{ file, url: page.url, source, tree }] : [],
  );

  return { pages, snapshots: new Map(Object.entries(modules)) };
}
