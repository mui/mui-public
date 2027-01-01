import { expect, it } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import { generateSearch } from '../node.js';
import type { ReferenceSnapshot } from '../reference/referenceTypes.js';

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

it('indexes a reference inside other elements under the heading above it', async () => {
  const of = '@test/price';

  const snapshot: ReferenceSnapshot = {
    version: 1,
    extras: {},
    additionalTypes: [],
    parts: {
      format: {
        kind: 'function',
        name: 'format',
        aliases: [],
        description: '',
        additionalTypes: [],
        links: {},
        signatures: [],
      },
    },
  };

  const search = async (name: string) => {
    const root = await createFixture({
      'price.mdx': `# Price\n\n## API\n\n<div><Reference of="${of}" name="${name}" /></div>`,
    });

    return generateSearch(
      { root, pages: [{ file: 'price.mdx', url: '/price' }] },
      {},
      {
        [of]: snapshot,
      },
    );
  };

  expect(await search('format')).toMatchObject([
    { parts: [{ title: 'format', url: '/price#api' }] },
  ]);
  await expect(search('toString')).rejects.toThrow('Missing API search data');
});
