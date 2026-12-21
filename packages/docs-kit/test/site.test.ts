import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluate } from '@mdx-js/mdx';
import * as runtime from 'react/jsx-runtime';
import * as ReactDOM from 'react-dom/server';
import { expect, it } from 'vitest';
import remarkDocs from '@mui/internal-docs-kit/remark';
import { generateSearch, parsePage, readMetadata } from '@mui/internal-docs-kit/node';
import { CodeBlock } from './site/src/CodeBlock';
import { navigation } from './site/src/navigation';

const root = join(import.meta.dirname, 'site');

async function readPage(route: string) {
  const path = join(root, 'src/app', route, 'page.mdx');
  const value = await readFile(path, 'utf8');

  return { path, value };
}

async function loadPage() {
  const { path, value } = await readPage('');

  const page = await evaluate(
    { path, value },
    { ...runtime, remarkPlugins: [[remarkDocs, { root }]] },
  );

  return { page, path, value };
}

it('uses the site title suffix for Next.js and the plain heading for navigation', async () => {
  const { page, path, value } = await loadPage();
  expect(page.metadata).toEqual({
    title: 'Guides | Storefront',
    description: 'Build a storefront.',
  });
  expect(readMetadata(parsePage(value, path)).title).toBe('Guides');
});

it('server renders the first fence highlighted and the next as plain text', async () => {
  const { page } = await loadPage();
  const view = ReactDOM.renderToStaticMarkup(page.default({ components: { CodeBlock } }));

  expect(view).toMatchInlineSnapshot(`
    "<h1>Guides</h1>
    <pre><span class="dk-function">formatPrice</span>(<span class="dk-number">250</span>);</pre>
    <pre>formatPrice(500);</pre>"
  `);
});

it('lets the site build navigation from the same pages used for search', async () => {
  const sources = await Promise.all(['', 'price'].map(readPage));

  const pages = generateSearch(
    { root, scope: 'pages' },
    sources.map(({ path, value }) => ({ file: path, tree: parsePage(value, path) })),
  );

  expect(pages.map((page) => page.title)).toEqual(['Guides', 'Prices']);
  expect(pages[1].sections[0]).toMatchObject({ title: 'Example', url: '/price#example' });
  expect(navigation(pages)).toEqual({
    Guides: [{ title: 'Prices', url: '/price', tags: ['New'] }],
  });
});
