import path from 'node:path';
import { expect, it } from 'vitest';
import { generateSearch, parsePage } from '../node.js';

const root = process.cwd();
const index = 'src/app/(docs)/guide/page.mdx';
const config = { root, pageIndexes: { Guide: index } };

function page(file: string, source: string) {
  return { file: path.resolve(root, file), tree: parsePage(source, file) };
}

it('reports all unlisted child routes with links for the owning index', () => {
  const pages = [
    page(index, '# Guide'),
    page('src/app/(docs)/guide/(start)/setup/page.mdx', '# Set up'),
    page('src/app/(docs)/guide/usage/page.mdx', '# Usage'),
  ];

  expect(() => generateSearch(config, pages)).toThrow(
    `${index}\n- [Set up](/guide/setup)\n- [Usage](/guide/usage)`,
  );
});

it('keeps hand-written labels and skips private, nested and unrelated pages', () => {
  const pages = [
    page(index, '- [Updates](/guide/releases) [New]\n- [Feed](/feed.xml) [External]'),
    page('src/app/(docs)/guide/releases/page.mdx', '# Releases'),
    page('src/app/(docs)/guide/releases/v1/page.mdx', '# Version 1'),
    page('src/app/(docs)/guide/_notes/page.mdx', '# Notes'),
    page(
      'src/app/(docs)/guide/draft/page.mdx',
      "export const metadata = { other: { audience: 'private' } };",
    ),
    page('src/app/other/page.mdx', '# Other'),
  ];

  expect(generateSearch(config, pages).data.Guide.pages).toMatchObject([
    { title: 'Updates', tags: ['New'] },
    { title: 'Feed', tags: ['External'] },
  ]);
});
