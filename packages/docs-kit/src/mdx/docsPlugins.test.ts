import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile, evaluate } from '@mdx-js/mdx';
import * as runtime from 'react/jsx-runtime';
import { expect, it } from 'vitest';
import remarkDocs from './remark.js';

it.for([
  {
    name: 'uses page order by default',
    first: '',
    second: '',
    queries: ['?variants&eager', '?variants'],
  },
  {
    name: 'counts opted-out demos toward the cutoff',
    first: 'eager={false}',
    second: '',
    queries: ['?variants', '?variants'],
  },
  {
    name: 'honors explicit eager on later demos',
    first: '',
    second: 'eager={true}',
    queries: ['?variants&eager', '?variants&eager'],
  },
])('$name', async ({ first, second, queries }, { onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'hero'));
  await mkdir(join(root, 'basic'));
  await writeFile(join(root, 'hero/index.ts'), 'export default {};');
  await writeFile(join(root, 'basic/index.js'), 'export default {};');

  const page = await compile(
    {
      path: join(root, 'page.mdx'),
      value: `<Demo src="./hero" ${first} />\n\n<Demo src="./basic" ${second} />`,
    },
    {
      remarkPlugins: [[remarkDocs, { root, config: { prehighlightDemoCount: 1 } }]],
    },
  );

  const output = String(page);
  expect(output).toContain(`"./hero/index.ts${queries[0]}"`);
  expect(output).toContain(`"./basic/index.js${queries[1]}"`);
  expect(output).not.toContain('eager:');
});

it('rejects dynamic eager values at compile time', async () => {
  await expect(
    compile(
      { path: 'page.mdx', value: '<Demo src="./hero" eager={enabled} />' },
      { remarkPlugins: [[remarkDocs, { config: {} }]] },
    ),
  ).rejects.toThrow('Demo eager must be a boolean literal');
});

it('preserves explicit metadata and fills in the title from the page', async () => {
  const page = await evaluate(
    { path: 'page.mdx', value: 'export const metadata = { description: "Details" }\n\n# Button' },
    { ...runtime, remarkPlugins: [[remarkDocs, { config: {} }]] },
  );

  expect(page.metadata).toEqual({ title: 'Button', description: 'Details' });
});

it('compiles a page without a file path', async () => {
  const page = await compile('# Button', {
    remarkPlugins: [[remarkDocs, { config: {} }]],
  });

  expect(String(page)).toContain('"title": "Button"');
});

it('reports that a relative demo needs an MDX file path', async () => {
  await expect(
    compile('<Demo src="./hero" />', { remarkPlugins: [[remarkDocs, { config: {} }]] }),
  ).rejects.toThrow('Demo needs an MDX file path to resolve its src');
});
