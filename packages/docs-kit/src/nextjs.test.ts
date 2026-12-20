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
])('uses $name for both demo loaders', ({ docs, next, root }) => {
  const config = withDocs(next, docs);
  const rules = Object.values(config.turbopack?.rules ?? {}).flat();
  const loader = { options: { root } };

  expect(rules).toMatchObject([{ loaders: [loader] }, { loaders: [loader] }]);
});
