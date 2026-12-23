import { expect, it } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import { generateSearch } from '../node.js';

it('indexes only listed pages in order and uses their URLs for sections and types', async () => {
  const root = await createFixture({
    'draft.mdx': '# Draft',
    'home.mdx': '# Guide\n\n- [Draft](/draft)',
    'setup.mdx': "export const metadata = { title: 'Installation' };\n\n## Start",
  });

  const pages = [
    { file: 'setup.mdx', url: '/guide/install' },
    { file: 'home.mdx', url: '/' },
  ];

  const records = await generateSearch({ root, pages }, { Options: '/guide/install#start' });

  expect(records).toMatchInlineSnapshot(`
    [
      {
        "audience": undefined,
        "description": "",
        "group": undefined,
        "keywords": undefined,
        "parts": [],
        "sections": [
          {
            "children": [],
            "title": "Start",
            "url": "/guide/install#start",
          },
        ],
        "slug": "installation",
        "tags": undefined,
        "title": "Installation",
        "types": {
          "start": [
            "Options",
          ],
        },
        "url": "/guide/install",
      },
      {
        "audience": undefined,
        "description": "",
        "group": undefined,
        "keywords": undefined,
        "parts": [],
        "sections": [],
        "slug": "guide",
        "tags": undefined,
        "title": "Guide",
        "types": {},
        "url": "/",
      },
    ]
  `);
});

it('indexes pages without an MDX file by title', async () => {
  const pages = [{ url: '/llms.txt', title: 'llms.txt' }];

  expect(await generateSearch({ pages })).toMatchObject([
    { url: '/llms.txt', title: 'llms.txt', slug: 'llms-txt', sections: [], parts: [] },
  ]);
});

it('returns no records when the site omits its page list', async () => {
  expect(await generateSearch({})).toEqual([]);
});

it('reports the file when a page lacks a public URL', async () => {
  const file = 'setup.mdx';
  await expect(generateSearch({ pages: [{ file, url: '' }] })).rejects.toThrow(
    'Missing public URL for setup.mdx',
  );
});
