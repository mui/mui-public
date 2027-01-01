import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { withDocs } from '@mui/internal-docs-kit/nextjs';
import { createFixture } from '../test/createFixture.js';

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

it('preserves existing rules for the demo file glob', () => {
  const glob = '*.{ts,tsx,js,jsx,mts,mjs}';
  const rule = { condition: { query: /^\?custom$/ }, loaders: ['custom-loader'], as: '*.js' };

  for (const existing of [rule, [rule]]) {
    const config = withDocs({ turbopack: { rules: { [glob]: existing } } }, {});

    expect(config.turbopack?.rules?.[glob]).toMatchObject([
      rule,
      { condition: { query: /^\?variants(?:&eager)?$/ } },
      { condition: { query: /^\?demo=[^&]+(?:&eager)?$/ } },
    ]);
  }
});

it('invalidates cached pages and demos when a file behind the config changes', async () => {
  const root = await createFixture({
    'docs-kit.config.mjs':
      "import { variants } from './variants.mjs';\nexport default { variants };",
    'variants.mjs': "export { variants } from './labels.mjs';",
    'labels.mjs': "export const variants = { Basic: { label: 'One' } };",
  });

  const mdx = { loader: 'mdx-loader', options: { remarkPlugins: ['remark-gfm'] } };

  function readKeys() {
    const config = withDocs({ turbopack: { rules: { '*.mdx': { loaders: [mdx] } } } }, { root });
    const base = { module: { rules: [] }, cache: { type: 'filesystem', version: 'next' } };
    config.webpack?.(base, {} as never);

    return [...Object.values(config.turbopack?.rules ?? {}).flat(), base.cache].map((item) =>
      JSON.stringify(item),
    );
  }

  const initial = readKeys();
  expect(readKeys()).toEqual(initial);

  await writeFile(join(root, 'labels.mjs'), "export const variants = { Basic: { label: 'Two' } };");
  const updated = readKeys();

  expect(updated.filter((key) => initial.includes(key))).toEqual([]);
});
