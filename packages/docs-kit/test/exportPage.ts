import { mdxToMarkdown, preparePages } from '../src/node.js';
import type { DocsConfig } from '../src/node.js';

export async function exportPage(config: DocsConfig, url: string) {
  const { pages, snapshots } = await preparePages(config);
  const page = pages.find((item) => item.url === url);

  if (!page) {
    throw new Error(`Missing ${url} in the listed pages`);
  }

  const { markdown } = await mdxToMarkdown(page.source, page.file, {
    ...config,
    tree: page.tree,
    snapshots,
  });

  return markdown;
}
