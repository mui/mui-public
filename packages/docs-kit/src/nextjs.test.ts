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
])('uses $name for all loaders', ({ docs, next, root }) => {
  const config = withDocs(next, docs);
  const rules = Object.values(config.turbopack?.rules ?? {}).flat();

  expect(rules).toMatchObject(Array(5).fill({ loaders: [{ options: { root } }] }));
});

const rule = { condition: { query: /^\?custom$/ }, loaders: ['custom-loader'], as: '*.js' };
const demoGlob = '*.{ts,tsx,js,jsx,mts,mjs}';
const searchGlob = '**/searchIndex.ts';
const configFile = 'docs-kit.config.mjs';

it.each([
  { name: 'a single rule', existing: rule },
  { name: 'a rule array', existing: [rule] },
])('keeps $name ahead of Docs Kit rules', ({ existing }) => {
  const rules = { [demoGlob]: existing, [searchGlob]: existing, [configFile]: existing };
  const config = withDocs({ turbopack: { rules } }, {});

  expect(config.turbopack?.rules).toMatchObject({
    [demoGlob]: [
      rule,
      { condition: { query: /^\?variants(?:&eager)?$/ } },
      { condition: { query: /^\?demo=[^&]+(?:&eager)?$/ } },
    ],
    [searchGlob]: [rule, { condition: { content: expect.any(RegExp) } }],
    [configFile]: [
      rule,
      { condition: { query: /^\?links$/ } },
      { condition: { query: /^\?types=/ } },
    ],
  });
});

it('bundles Docs Kit so that the Pages Router can load the search index', () => {
  const config = withDocs({ transpilePackages: ['ui'] }, {});

  expect(config.transpilePackages).toEqual(['ui', '@mui/internal-docs-kit']);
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
