import { evaluate } from '@mdx-js/mdx';
import * as runtime from 'react/jsx-runtime';
import { expect, it } from 'vitest';
import remarkDocs from './remark.js';

it('preserves explicit metadata and fills in the title from the page', async () => {
  const page = await evaluate(
    { path: 'page.mdx', value: 'export const metadata = { description: "Details" }\n\n# Button' },
    { ...runtime, remarkPlugins: [[remarkDocs, { config: {} }]] },
  );

  expect(page.metadata).toEqual({ title: 'Button', description: 'Details' });
});
