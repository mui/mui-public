import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile } from '@mdx-js/mdx';
import { afterEach, it, expect } from 'vitest';
import { remarkDocs } from '../src/mdx.js';
import { collectDemo, variantsFor } from '../src/node.js';
import { anchorForFile } from '../src/index.js';

it('keeps shared file anchors stable', () => {
  expect(anchorForFile('hero', 'CssModules', 'useInvalidFeedback.ts')).toBe(
    'hero:css-modules:use-invalid-feedback.ts',
  );
  expect(anchorForFile('hero', 'CssModules', '_index.module.css')).toBe(
    'hero:css-modules:private-index.module.css',
  );
});

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

it('uses the supplied entry and visits shared and circular imports once', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const entry = join(root, 'index.tsx');
  const shared = join(root, 'shared.ts');
  await writeFile(entry, 'export default null;');
  await writeFile(shared, "import './index';");
  const inputs: string[] = [];

  const demo = await collectDemo(
    entry,
    { root, repoRoot: root },
    {
      source: "export * from './shared'; import('./shared.ts');",
      onRead: (file) => inputs.push(file),
    },
  );

  expect(inputs).toEqual([shared]);
  expect(demo.files.map((file) => file.name)).toEqual(['index.tsx', 'shared.ts']);
});

it('keeps local paths when a shared filename collides', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const entry = join(root, 'demo/index.tsx');
  await mkdir(join(root, 'demo'));
  await mkdir(join(root, 'shared'));
  await writeFile(entry, "import '../shared/icon'; import './icon';");
  await writeFile(join(root, 'demo/icon.ts'), 'export default 1;');
  await writeFile(join(root, 'shared/icon.ts'), "export * from '../demo/icon';");

  const { files } = await collectDemo(entry, { root, repoRoot: root });

  expect(files.map((file) => file.name)).toEqual(['index.tsx', 'shared/icon.ts', 'icon.ts']);
  expect(files[0].source).toBe("import './shared/icon'; import './icon';");
  expect(files[1].source).toBe("export * from '../icon';");
});

it('keeps nested files and directory imports while handling underscore indexes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const entry = join(root, 'demo/index.tsx');
  await mkdir(join(root, 'demo/utils'), { recursive: true });
  await writeFile(
    entry,
    "import './utils'; import './utils/style.css'; import './index.module.css'; import '../_index.module.css'; import '../_index.ts';",
  );
  await writeFile(join(root, 'demo/utils/index.ts'), 'export default 1;');
  await writeFile(join(root, 'demo/utils/style.css'), '.utility {}');
  await writeFile(join(root, 'demo/index.module.css'), '.local {}');
  await writeFile(join(root, '_index.module.css'), '.shared {}');
  await writeFile(join(root, '_index.ts'), 'export default 2;');

  const { files } = await collectDemo(entry, { root, repoRoot: root });

  expect(files.map((file) => file.name)).toEqual([
    'index.tsx',
    'utils/index.ts',
    'utils/style.css',
    'index.module.css',
    '_index.module.css',
    'index.ts',
  ]);
  expect(files[0].source).toBe(
    "import './utils'; import './utils/style.css'; import './index.module.css'; import './_index.module.css'; import './index.ts';",
  );
});

it.each(['ts', 'tsx', 'js', 'jsx', 'mts', 'mjs'])('resolves variants in index.%s', async (ext) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const demo = join(root, 'hero');
  await mkdir(join(demo, 'helpers'), { recursive: true });
  await writeFile(join(demo, 'example.tsx'), "export default 'plain';");
  await writeFile(join(demo, 'custom.jsx'), "export default 'custom';");
  await writeFile(
    join(demo, `index.${ext}`),
    [
      "import Custom from './custom';",
      "import Example from './example';",
      "throw new Error('never execute the index');",
      'export default { Plain: Example, Custom };',
    ].join('\n'),
  );

  const config = {
    root,
    variants: { Custom: { label: 'Custom styles' }, Other: { label: 'Unused' } },
  };

  expect(await variantsFor(demo, config)).toEqual([
    { name: 'Plain', label: 'Plain', entry: join(demo, 'example.tsx') },
    { name: 'Custom', label: 'Custom styles', entry: join(demo, 'custom.jsx') },
  ]);

  const path = join(root, 'page.mdx');
  const value = '<Demo src="./hero" />';

  const page = await compile({ path, value }, { remarkPlugins: [[remarkDocs, { root, config }]] });

  expect(String(page)).toContain(`./hero/index.${ext}?variants&eager`);
});

it.each([
  ['hero', 'hero.ts', 'Price'],
  ['hero.ts', 'hero.ts', 'Price'],
  ['hero/', 'hero/index.ts', 'Basic'],
  ['hero/index.ts', 'hero/index.ts', 'Basic'],
])('resolves ./%s to %s in MDX and Node', async (src, entry, name) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const demo = join(root, 'hero');
  await mkdir(demo);
  await writeFile(join(demo, 'Price.tsx'), 'export default null;');
  await writeFile(`${demo}.ts`, "import Price from './hero/Price'; export default { Price };");
  await writeFile(join(demo, 'index.ts'), "import Basic from './Price'; export default { Basic };");

  const page = await compile(
    { path: join(root, 'page.mdx'), value: `<Demo src="./${src}" />` },
    { remarkPlugins: [[remarkDocs, { root, config: {} }]] },
  );

  expect(String(page)).toContain(`./${entry}?variants&eager`);
  expect(String(page)).toContain('id: "hero"');

  const variants = [{ name, label: name, entry: join(demo, 'Price.tsx') }];
  expect(await variantsFor(join(root, src), {})).toEqual(variants);
  expect(await variantsFor(src, { root })).toEqual(variants);
});

it('requires a docs root for relative demo paths', async () => {
  await expect(variantsFor('./hero.ts', {})).rejects.toThrow('requires an absolute config.root');
});

it('reports a variant without a default import at the demo index', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const file = join(root, 'index.ts');
  await writeFile(file, "import { Example } from './example'; export default { Example };");
  await expect(variantsFor(root, {})).rejects.toThrow(
    `${file}: Expected a default import for "Example"`,
  );
});

it.each(['mts', 'mjs'])('includes and rewrites shared imports from a .%s variant', async (ext) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  await mkdir(join(root, 'demo'));
  const entry = join(root, 'demo', `example.${ext}`);
  await writeFile(entry, "export { default } from '../helper.js';");
  await writeFile(join(root, 'helper.js'), 'export default 42;');

  const { files } = await collectDemo(entry, { root, repoRoot: root });

  expect(files.map(({ name, source }) => ({ name, source }))).toEqual([
    { name: `example.${ext}`, source: "export { default } from './helper.js';" },
    { name: 'helper.js', source: 'export default 42;' },
  ]);
});
