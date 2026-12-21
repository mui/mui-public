import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluate } from '@mdx-js/mdx';
import * as runtime from 'react/jsx-runtime';
import * as ReactDOM from 'react-dom/server';
import { expect, it } from 'vitest';
import remarkDocs from '@mui/internal-docs-kit/remark';
import { generateSearch, parsePage, readMetadata } from '@mui/internal-docs-kit/node';
import { CodeBlock } from './site/src/CodeBlock';

const root = join(import.meta.dirname, 'site');

async function loadPage() {
  const path = join(root, 'src/app/page.mdx');
  const value = await readFile(path, 'utf8');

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

it('links search results to the IDs rendered by Remark', async () => {
  const file = 'headings.mdx';
  const path = join(root, file);
  const value = await readFile(path, 'utf8');

  const page = await evaluate(
    { path, value },
    { ...runtime, remarkPlugins: [[remarkDocs, { root }]] },
  );

  const view = ReactDOM.renderToStaticMarkup(page.default({}));
  const [guide] = await generateSearch({ root, pages: [{ file, url: '/guide' }] });
  const ids = ['a-users-guide', 'shadcnui', 'shadcnui-1', 'shadcnui-1-1', 'notes-1'];

  expect(guide.slug).toBe('design-and-ui');
  expect(guide.sections.map(({ url }) => url)).toEqual(ids.map((id) => `/guide#${id}`));
  expect(Array.from(view.matchAll(/<h2 id="([^"]+)"/g), ([, id]) => id)).toEqual(ids);
});

it('uses the navigation title for search and keeps the page URL and headings', async () => {
  const { default: docs } = await import(join(root, 'docs-kit.config.mjs'));
  const pages = await generateSearch({ ...docs, root, scope: 'pages' });

  expect(pages).toMatchObject([
    {
      title: 'Pricing',
      slug: 'pricing',
      url: '/price',
      tags: ['New'],
      sections: [{ title: 'Example', url: '/price#example' }],
    },
  ]);
});
