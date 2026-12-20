/** @satisfies {import('@mui/internal-docs-kit/node').DocsConfig} */
const docsConfig = {
  // Highlight the first code block on each page at compile time. Defer the rest to the browser.
  prehighlightCodeBlockCount: 1,

  // Turn the "Guides" heading into the page title "Guides | Storefront".
  titleSuffix: ' | Storefront',
};

export default docsConfig;
