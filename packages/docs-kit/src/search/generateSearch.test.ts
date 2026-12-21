import path from 'node:path';
import { expect, it } from 'vitest';
import { generateSearch, parsePage } from '../node.js';

const root = process.cwd();

function page(file: string, source: string) {
  return { file: path.resolve(root, file), tree: parsePage(source, file) };
}

it('returns each input page in order, regardless of depth or audience', () => {
  const pages = [
    page('src/app/(docs)/guide/releases/v1/page.mdx', '# Version 1'),
    page('src/app/(docs)/guide/page.mdx', '# Guide\n\n- Read [this](/guide) first.'),
    page(
      'src/app/draft/page.mdx',
      "export const metadata = { other: { audience: 'private', tags: ['Draft'] } };\n\n# Notes",
    ),
  ];

  expect(generateSearch({ root }, pages)).toMatchObject([
    { title: 'Version 1', url: '/guide/releases/v1' },
    { title: 'Guide', url: '/guide' },
    { title: 'Notes', url: '/draft', audience: 'private', tags: ['Draft'] },
  ]);
});

it('uses custom URLs for sections and API types on a page with an explicit title', () => {
  const setup = page(
    'src/app/setup/page.mdx',
    "export const metadata = { title: 'Installation' };\n\n## Start",
  );

  const records = generateSearch(
    { root, pageUrl: () => '/install', slugifyHeading: (title) => title.toUpperCase() },
    [setup],
    { Options: '/install#START' },
  );

  expect(records).toMatchObject([
    {
      title: 'Installation',
      url: '/install',
      sections: [{ title: 'Start', url: '/install#START' }],
      types: { START: ['Options'] },
    },
  ]);
});
