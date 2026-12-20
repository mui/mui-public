/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
const docsConfig = {
  // Highlight the first code block on each page at compile time. Defer the rest to the browser.
  prehighlightCodeBlockCount: 1,

  // Prehighlight the first demo on each page unless the demo overrides it.
  prehighlightDemoCount: 1,

  // Build the Guides group from links on the home page.
  pageIndexes: { Guides: 'src/app/page.mdx' },

  // Turn the "Guides" heading into the page title "Guides | Storefront".
  titleSuffix: ' | Storefront',
};

export default docsConfig;
