import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { generate } from '../node.js';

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

    expect(await readFile(join(root, 'public/react/button.md'), 'utf8')).toContain('# Button');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
