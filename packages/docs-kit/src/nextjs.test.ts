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
