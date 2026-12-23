import { navigation } from './src/navigation.mjs';

/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
const docsConfig = {
  // Map storefront URLs to their MDX files, keeping optional navigation titles and sections.
  pages: Object.entries(navigation).flatMap(([group, pages]) =>
    pages.map((page) => ({ ...page, group, file: `src/app${page.url}/page.mdx` })),
  ),

  // Highlight the first code block on each page at compile time. Defer the rest to the browser.
  prehighlightCodeBlockCount: 1,

  // Prehighlight the first demo on each page unless the demo overrides it.
  prehighlightDemoCount: 1,

  // Turn the "Guides" heading into the page title "Guides | Storefront".
  titleSuffix: ' | Storefront',
};

export default docsConfig;
