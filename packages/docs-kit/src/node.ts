export type { DocsConfig } from './docsConfig.js';

export { collectDemo } from './demo/collectDemo.js';

export { variantsFor } from './demo/resolveVariants.js';

export { parsePage } from './mdx/parsePage.js';

export {
  mdxToMarkdown,
  type MarkdownOptions,
  type MarkdownSerializer,
} from './mdx/mdxToMarkdown.js';

export { preparePages, type PreparedPage } from './generation/preparePages.js';

export { getTypesPath, referenceKey } from './reference/snapshotKeys.js';

export {
  checkDocsData as check,
  generateDocsData as generate,
  prepareDocsData as prepare,
} from './generation/generateDocsData.js';

export { writeChanged } from './generation/writeChanged.js';

export { generateSearch } from './search/generateSearch.js';

export { readMetadata } from './mdx/readMetadata.js';
