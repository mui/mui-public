import { join } from 'node:path';
import { expect, it } from 'vitest';
import { withDocs } from '@mui/internal-docs-kit/nextjs';

const repo = join(import.meta.dirname, '..');
const site = join(repo, 'test/site');

it.each([
  {
    name: 'the docs root',
    docs: { root: site },
    next: { outputFileTracingRoot: repo, turbopack: { root: repo } },
    root: site,
  },
  {
    name: 'the tracing root',
    docs: {},
    next: { outputFileTracingRoot: repo, turbopack: { root: site } },
    root: repo,
  },
  { name: 'the Turbopack root', docs: {}, next: { turbopack: { root: site } }, root: site },
  { name: 'the working directory', docs: {}, next: {}, root: process.cwd() },
])('uses $name for all loaders', ({ docs, next, root }) => {
  const config = withDocs(next, docs);
  const rules = Object.values(config.turbopack?.rules ?? {}).flat();
  const loader = { options: { root } };

  expect(rules).toMatchObject([
    { loaders: [loader] },
    { loaders: [loader] },
    { loaders: [loader] },
  ]);
});

const rule = { condition: { query: /^\?custom$/ }, loaders: ['custom-loader'], as: '*.js' };

it.each([
  { name: 'a single rule', existing: rule },
  { name: 'a rule array', existing: [rule] },
])('preserves $name for the demo file glob', async ({ existing }) => {
  const glob = '*.{ts,tsx,js,jsx,mts,mjs}';
  const config = await withDocs({ turbopack: { rules: { [glob]: existing } } }, {});

  expect(config.turbopack?.rules?.[glob]).toMatchObject([
    rule,
    { condition: { query: /^\?variants(?:&eager)?$/ } },
    { condition: { query: /^\?demo=[^&]+(?:&eager)?$/ } },
  ]);
});

it('preserves existing rules for the search index file', () => {
  const glob = '**/searchIndex.ts';
  const config = withDocs({ turbopack: { rules: { [glob]: rule } } }, {});

  expect(config.turbopack?.rules?.[glob]).toMatchObject([
    rule,
    { condition: { content: /@mui\/internal-docs-kit\/search-index/ } },
  ]);
});
