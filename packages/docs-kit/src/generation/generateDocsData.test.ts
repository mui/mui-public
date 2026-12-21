import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { generate } from '../node.js';

it('generates only listed pages in order, including literal route groups', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));

  const directory = 'src/app/(docs)';
  await mkdir(join(root, directory), { recursive: true });
  await writeFile(join(root, directory, 'page.mdx'), '# Home');
  await writeFile(join(root, 'intro.mdx'), '# Getting started');
  await writeFile(join(root, 'src/app/page.mdx'), '<Reference of="unlisted" />');

  await generate({
    root,
    pages: [
      { file: 'intro.mdx', url: '/start', title: 'Intro' },
      { file: `${directory}/page.mdx`, url: '/docs' },
    ],
  });

  const pages = JSON.parse(await readFile(join(root, '.docs-kit/search.json'), 'utf8'));
  expect(pages).toMatchObject([
    { title: 'Intro', url: '/start' },
    { title: 'Home', url: '/docs' },
  ]);
});

it('refreshes search after prose edits and relinks references after heading edits', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));

  const writePage = (title: string, subtitle: string) =>
    writeFile(
      join(root, 'example.mdx'),
      `# Example\n\n<Subtitle>${subtitle}</Subtitle>\n\n## ${title}\n\n<Reference of="@test/example" />`,
    );

  const read = (file: string) => readFile(join(root, '.docs-kit', file), 'utf8');

  await writeFile(join(root, 'example.ts'), 'export function example() {}');
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { paths: { '@test/example': ['./example.ts'] }, types: [] },
    }),
  );
  await writePage('Usage', 'Before');

  const watcher = await generate(
    { root, pages: [{ file: 'example.mdx', url: '/docs/example' }] },
    { watchMode: 'watch' },
  );

  onTestFinished(async () => {
    await watcher?.close();
  });

  await writePage('Usage', 'After');
  await expect.poll(() => read('search.json')).toContain('After');
  expect(await read('links.json')).toContain('/docs/example#usage');

  await writePage('Details', 'After');
  await expect.poll(() => read('links.json')).toContain('/docs/example#details');
  await expect.poll(() => read('search.json')).toContain('/docs/example#details');
});
