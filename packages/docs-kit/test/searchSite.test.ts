// @vitest-environment jsdom

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useSearch } from '@mui/internal-docs-kit';
import type { SearchPage } from '@mui/internal-docs-kit';
import { generate } from '@mui/internal-docs-kit/node';

it('finds the API section by a parameter from the generated search data', async ({
  onTestFinished,
}) => {
  const root = join(import.meta.dirname, 'site');
  const { default: docs } = await import(join(root, 'docs-kit.config.mjs'));
  const generatedDir = await mkdtemp(join(tmpdir(), 'docs-kit-search-'));
  onTestFinished(() => rm(generatedDir, { recursive: true, force: true }));

  await generate({ ...docs, root, generatedDir });
  const pages: SearchPage[] = JSON.parse(await readFile(join(generatedDir, 'search.json'), 'utf8'));
  const load = async () => ({ default: pages });
  const { result, unmount } = renderHook(() => useSearch({ pages: load, query: 'cents' }));
  onTestFinished(unmount);

  await waitFor(() => expect(result.current.isSearchPending).toBe(false));

  expect(result.current.results.results).toMatchObject([
    {
      group: 'API Reference',
      items: [{ type: 'api', title: 'Pricing ‣ formatPrice', url: '/price#api-reference' }],
    },
  ]);
});
