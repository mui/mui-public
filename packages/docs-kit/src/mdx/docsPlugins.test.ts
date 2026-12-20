import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile, evaluate } from '@mdx-js/mdx';
import * as runtime from 'react/jsx-runtime';
import { expect, it } from 'vitest';
import remarkDocs from './remark.js';
import rehypeTypeLinks from './rehype.js';

it('imports demo indexes, references and type links', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'hero'));
  await mkdir(join(root, 'basic'));
  await writeFile(join(root, 'hero/index.ts'), 'export default {};');
  await writeFile(join(root, 'basic/index.js'), 'export default {};');

  const page = await compile(
    {
      path: join(root, 'page.mdx'),
      value:
        '<Demo src="./hero" />\n\n<Demo src="./basic" />\n\n<Reference of="@site/ui" />\n\n`Button`',
    },
    {
      remarkPlugins: [[remarkDocs, { root, config: { prehighlightDemoCount: 1 } }]],
      rehypePlugins: [[rehypeTypeLinks, { root }]],
    },
  );

  const output = String(page);
  expect(output).toContain('./hero/index.ts?variants&eager');
  expect(output).toContain('./basic/index.js?variants');
  expect(output).not.toContain('./basic/index.js?variants&eager');
  expect(output).toContain('./docs-kit.config.mjs?types=%40site%2Fui');
  expect(output).toContain('./docs-kit.config.mjs?links');
});

it('preserves explicit metadata and fills in the title from the page', async () => {
  const page = await evaluate(
    { path: 'page.mdx', value: 'export const metadata = { description: "Details" }\n\n# Button' },
    { ...runtime, remarkPlugins: [[remarkDocs, { config: {} }]] },
  );

  expect(page.metadata).toEqual({ title: 'Button', description: 'Details' });
});
