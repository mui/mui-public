import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { generate, mdxToMarkdown, preparePages } from '../node.js';

it('matches a literal Next.js route group in an include glob', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));

  try {
    const directory = 'src/app/(docs)/react';
    await mkdir(join(root, directory, 'button'), { recursive: true });
    await writeFile(join(root, directory, 'page.mdx'), '- [Button](/react/button)');
    await writeFile(join(root, directory, 'button/page.mdx'), '# Button');

    await generate({
      root,
      include: ['src/app/(docs)/react/**/page.mdx'],
      pageIndexes: { React: `${directory}/page.mdx` },
    });

    expect(await readFile(join(root, '.docs-kit/search.json'), 'utf8')).toContain('/react/button');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('refreshes search after prose edits and relinks references after heading edits', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  const directory = join(root, 'src/app/docs');

  const writePage = (title: string, subtitle: string) =>
    writeFile(
      join(directory, 'example/page.mdx'),
      `# Example\n\n<Subtitle>${subtitle}</Subtitle>\n\n## ${title}\n\n<Reference of="@test/example" />`,
    );

  const read = (file: string) => readFile(join(root, '.docs-kit', file), 'utf8');

  await mkdir(join(directory, 'example'), { recursive: true });
  await writeFile(join(directory, 'page.mdx'), '- [Example](/docs/example)');
  await writeFile(join(root, 'example.ts'), 'export function example() {}');
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { paths: { '@test/example': ['./example.ts'] }, types: [] },
    }),
  );
  await writePage('Usage', 'Before');

  const watcher = await generate(
    { root, pageIndexes: { Docs: 'src/app/docs/page.mdx' } },
    { watchMode: 'watch' },
  );

  try {
    await writePage('Usage', 'After');
    await expect.poll(() => read('search.json')).toContain('After');
    expect(await read('links.json')).toContain('/docs/example#usage');

    await writePage('Details', 'After');
    await expect.poll(() => read('links.json')).toContain('/docs/example#details');
    await expect.poll(() => read('search.json')).toContain('/docs/example#details');
  } finally {
    await watcher?.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('prepares API references for downstream scripts without writing build files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));

  try {
    await writeFile(join(root, 'page.mdx'), '# Button\n\n<Reference of="@test/button" />');
    await writeFile(join(root, 'button.ts'), '/** Opens a dialog. */\nexport function Button() {}');
    await writeFile(
      join(root, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          module: 'esnext',
          moduleResolution: 'bundler',
          paths: { '@test/button': ['./button.ts'] },
          types: [],
        },
      }),
    );

    const config = { root, include: ['page.mdx'] };
    const { pages, snapshots } = await preparePages(config);
    const [page] = pages;

    const { markdown } = await mdxToMarkdown(page.source, page.file, {
      ...config,
      tree: page.tree,
      snapshots,
    });

    expect(markdown).toContain('Opens a dialog.');
    expect(await readdir(root)).not.toContain('.docs-kit');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
