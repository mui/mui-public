import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluate } from '@mdx-js/mdx';
import * as runtime from 'react/jsx-runtime';
import * as ReactDOM from 'react-dom/server';
import { expect, it } from 'vitest';
import remarkDocs from '@mui/internal-docs-kit/remark';
import { check, generateSearch, parsePage, readMetadata } from '@mui/internal-docs-kit/node';
import type { DocsConfig } from '@mui/internal-docs-kit/node';
import { createFixture } from './createFixture.js';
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
    "<h1 id="guides">Guides</h1>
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

  expect(view).toMatchInlineSnapshot(`
    "<h1 id="design-and-ui">Design &amp; UI</h1>
    <h2 id="a-users-guide">A user&#x27;s guide</h2>
    <h2 id="shadcnui">shadcn/ui [Preview]</h2>
    <h2 id="shadcnui-1">shadcn/ui</h2>
    <h2 id="shadcnui-1-1">shadcnui 1</h2>
    <blockquote>
    <h3 id="notes">Notes [New]</h3>
    </blockquote>
    <h2 id="notes-1">Notes</h2>"
  `);
  expect(guide.slug).toBe('design-and-ui');
  expect(guide.sections).toMatchInlineSnapshot(`
    [
      {
        "children": [],
        "title": "A user's guide",
        "url": "/guide#a-users-guide",
      },
      {
        "children": [],
        "tags": [
          "Preview",
        ],
        "title": "shadcn/ui",
        "url": "/guide#shadcnui",
      },
      {
        "children": [],
        "title": "shadcn/ui",
        "url": "/guide#shadcnui-1",
      },
      {
        "children": [],
        "title": "shadcnui 1",
        "url": "/guide#shadcnui-1-1",
      },
      {
        "children": [],
        "title": "Notes",
        "url": "/guide#notes-1",
      },
    ]
  `);
});

it('uses custom heading IDs in the page and in search', async () => {
  const value = [
    '# Forms',
    '## React Hook Form',
    '### Validation',
    '### Validation',
    '## Validation',
  ].join('\n\n');

  const root = await createFixture({ 'forms.mdx': value });

  const config: DocsConfig = {
    pages: [{ file: 'forms.mdx', url: '/forms' }],
    getHeadingId: ({ depth, parents }) =>
      depth === 3 ? `${parents.join('-').replaceAll(' ', '-').toLowerCase()}-rules` : undefined,
  };

  const page = await evaluate(
    { path: join(root, 'forms.mdx'), value },
    { ...runtime, remarkPlugins: [[remarkDocs, { root, config }]] },
  );

  const view = ReactDOM.renderToStaticMarkup(page.default({}));
  const [{ sections }] = await generateSearch({ ...config, root });
  const ids = sections.flatMap(({ url, children }) => [url, ...children.map((item) => item.url)]);

  expect(Array.from(view.matchAll(/ id="([^"]+)"/g), ([, id]) => id)).toEqual([
    'forms',
    'react-hook-form',
    'forms-react-hook-form-rules',
    'forms-react-hook-form-rules-1',
    'validation',
  ]);
  expect(ids).toEqual([
    '/forms#react-hook-form',
    '/forms#forms-react-hook-form-rules',
    '/forms#forms-react-hook-form-rules-1',
    '/forms#validation',
  ]);
});

it('uses the navigation title for search and keeps the page URL and headings', async () => {
  const { default: docs } = await import(join(root, 'docs-kit.config.mjs'));
  const pages = await generateSearch({ ...docs, root, scope: 'pages' });

  expect(pages).toMatchInlineSnapshot(`
    [
      {
        "audience": undefined,
        "description": "",
        "group": "Guides",
        "keywords": undefined,
        "sections": [
          {
            "children": [],
            "title": "Example",
            "url": "/price#example",
          },
          {
            "children": [],
            "title": "API reference",
            "url": "/price#api-reference",
          },
        ],
        "slug": "pricing",
        "tags": [
          "New",
        ],
        "title": "Pricing",
        "url": "/price",
      },
    ]
  `);
});

it('has up-to-date API data', async () => {
  const { default: docs } = await import(join(root, 'docs-kit.config.mjs'));

  await expect(check({ ...docs, root })).resolves.toBeUndefined();
});
