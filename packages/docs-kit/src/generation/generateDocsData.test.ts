import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import { generate } from '../node.js';

it('generates only listed pages in order, including literal route groups', async () => {
  const root = await createFixture({
    'src/app/(docs)/page.mdx': '# Home',
    'intro.mdx': '# Getting started',
    'src/app/page.mdx': '<Reference of="unlisted" />',
  });

  await generate({
    root,
    pages: [
      { file: 'intro.mdx', url: '/start', title: 'Intro' },
      { file: 'src/app/(docs)/page.mdx', url: '/docs' },
    ],
  });

  const pages = JSON.parse(await readFile(join(root, '.docs-kit/search.json'), 'utf8'));

  expect(pages).toMatchInlineSnapshot(`
    [
      {
        "description": "",
        "parts": [],
        "sections": [],
        "slug": "intro",
        "title": "Intro",
        "types": {},
        "url": "/start",
      },
      {
        "description": "",
        "parts": [],
        "sections": [],
        "slug": "home",
        "title": "Home",
        "types": {},
        "url": "/docs",
      },
    ]
  `);
});

it('refreshes search after prose edits and relinks references after heading edits', async () => {
  const root = await createFixture({
    'example.ts': 'export function example() {}',
    'tsconfig.json': JSON.stringify({
      compilerOptions: { paths: { '@test/example': ['./example.ts'] }, types: [] },
    }),
  });

  const writePage = (title: string, subtitle: string) =>
    writeFile(
      join(root, 'example.mdx'),
      `# Example\n\n<Subtitle>${subtitle}</Subtitle>\n\n## ${title}\n\n<Reference of="@test/example" />`,
    );

  const read = (file: string) => readFile(join(root, '.docs-kit', file), 'utf8');

  await writePage('Usage', 'Before');

  const watcher = await generate(
    {
      root,
      pages: [
        { file: 'example.mdx', url: '/docs/example' },
        { url: '/llms.txt', title: 'llms.txt' },
      ],
    },
    { watchMode: 'watch' },
  );

  onTestFinished(async () => {
    await watcher?.close();
  });

  await writePage('Usage', 'After');
  await expect.poll(() => read('search.json')).toContain('After');
  expect(JSON.parse(await read('links.json'))).toMatchInlineSnapshot(`
    {
      "example": "/docs/example#usage",
    }
  `);

  await writePage('Details', 'After');
  await expect.poll(() => read('links.json')).toContain('/docs/example#details');
  await expect.poll(() => read('search.json')).toContain('/docs/example#details');
});
