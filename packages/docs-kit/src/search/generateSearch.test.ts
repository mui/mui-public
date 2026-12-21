import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { generateSearch } from '../node.js';

it('indexes only listed pages in order and uses their URLs for sections and types', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));

  await writeFile(join(root, 'draft.mdx'), '# Draft');
  await writeFile(join(root, 'home.mdx'), '# Guide\n\n- [Draft](/draft)');
  await writeFile(
    join(root, 'setup.mdx'),
    "export const metadata = { title: 'Installation' };\n\n## Start",
  );

  const pages = [
    { file: 'setup.mdx', url: '/guide/install' },
    { file: 'home.mdx', url: '/' },
  ];

  const records = await generateSearch({ root, pages }, { Options: '/guide/install#start' });

  expect(records).toMatchObject([
    {
      title: 'Installation',
      url: '/guide/install',
      sections: [{ title: 'Start', url: '/guide/install#start' }],
      types: { start: ['Options'] },
    },
    { title: 'Guide', url: '/' },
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
