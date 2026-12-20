export type { DocsConfig } from './docsConfig.js';

export { collectDemo } from './demo/collectDemo.js';

export { variantsFor } from './demo/resolveVariants.js';

export { parsePage } from './mdx/parsePage.js';

export {
  mdxToMarkdown,
  type MarkdownOptions,
  type MarkdownSerializer,
} from './mdx/mdxToMarkdown.js';

export { preparePages, type SourcePage } from './generation/readPages.js';

export { getTypesPath, referenceKey } from './reference/snapshotKeys.js';

export { generateDocsData as generate } from './generation/generateDocsData.js';

export { writeChanged } from './generation/writeChanged.js';

export { generateSitemap as generateSearch } from './search/generateSitemap.js';

export { readMetadata } from './mdx/readMetadata.js';
