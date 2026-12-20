import { compile, evaluate } from '@mdx-js/mdx';
import * as runtime from 'react/jsx-runtime';
import { expect, it } from 'vitest';
import remarkDocs from './remark.js';
import rehypeTypeLinks from './rehype.js';

it('exposes the demo index, reference and type links as imports for Next.js', async () => {
  const page = await compile(
    {
      path: 'page.mdx',
      value:
        '<Demo src="./hero" />\n\n<Demo src="./basic" />\n\n<Reference of="@site/ui" />\n\n`Button`',
    },
    {
      remarkPlugins: [[remarkDocs, { config: { prehighlightDemoCount: 1 } }]],
      rehypePlugins: [rehypeTypeLinks],
    },
  );

  const output = String(page);
  expect(output).toContain('./hero/index.ts?variants&eager');
  expect(output).toContain('./basic/index.ts?variants');
  expect(output).not.toContain('./basic/index.ts?variants&eager');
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
