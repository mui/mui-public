import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluate } from '@mdx-js/mdx';
import * as runtime from 'react/jsx-runtime';
import { expect, it } from 'vitest';
import remarkDocs from '@mui/internal-docs-kit/remark';
import { parsePage, readMetadata } from '@mui/internal-docs-kit/node';

const root = join(import.meta.dirname, 'site');

it('uses the site title suffix for Next.js and the plain heading for navigation', async () => {
  const path = join(root, 'src/app/page.mdx');
  const value = await readFile(path, 'utf8');

  const page = await evaluate(
    { path, value },
    { ...runtime, remarkPlugins: [[remarkDocs, { root }]] },
  );

  expect(page.metadata).toEqual({
    title: 'Guides | Storefront',
    description: 'Build a storefront.',
  });
  expect(readMetadata(parsePage(value, path)).title).toBe('Guides');
});
