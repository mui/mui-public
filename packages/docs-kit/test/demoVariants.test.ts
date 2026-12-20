import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile } from '@mdx-js/mdx';
import { afterEach, it, expect } from 'vitest';
import { remarkDocs } from '../src/mdx.js';
import { collectDemo, mdxToMarkdown, preparePages, variantsFor } from '../src/node.js';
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

it('converts demos to Markdown including imports shared across variants', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const page = join(root, 'src/app/button');
  const entry = join(page, 'demos/hero/tailwind');
  await mkdir(entry, { recursive: true });
  await writeFile(
    join(page, 'demos/hero/index.ts'),
    "import Button from './tailwind'; export default { Button };",
  );
  await writeFile(join(page, 'page.mdx'), '# Button\n\n<Demo src="./demos/hero" />');
  await writeFile(
    join(entry, 'index.tsx'),
    "import {Icon} from '../../icons';\nexport default function Button(){return <Icon/>;}",
  );
  await writeFile(join(page, 'demos/icons.tsx'), 'export function Icon(){return <svg/>;}');

  const { pages, snapshots } = await preparePages({ root });
  const [button] = pages;

  const { markdown } = await mdxToMarkdown(button.source, button.file, {
    root,
    tree: button.tree,
    snapshots,
  });

  expect(markdown).toContain("import {Icon} from './icons'");
  expect(markdown).toContain('export function Icon()');
});

it('rejects unregistered components with the MDX location', async () => {
  await expect(mdxToMarkdown('# Button\n\n<Example />', 'button.mdx')).rejects.toThrow(
    'button.mdx:3: Unknown component: Example',
  );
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

it('includes site aliases in Markdown and preserves workspace imports', async () => {
  const repoRoot = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(repoRoot);
  const root = join(repoRoot, 'docs');
  const entry = join(root, 'hero/tailwind');
  await mkdir(entry, { recursive: true });
  const paths = { '@demo/*': ['./*'], '@ui/button': ['../button.ts'] };
  await writeFile(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { paths } }));
  await writeFile(join(repoRoot, 'button.ts'), 'export const workspace = true;');
  await writeFile(
    join(root, 'hero/index.ts'),
    "import Demo from '@demo/hero/tailwind'; export default { Demo };",
  );
  await writeFile(join(root, 'theme.css'), '.button {}');
  await writeFile(join(entry, 'index.tsx'), "import '@demo/theme.css'; import '@ui/button';");

  const config = { root, repoRoot };
  const { files } = await collectDemo(join(entry, 'index.tsx'), config);

  expect(files.map((file) => file.path)).toEqual([
    'docs/hero/tailwind/index.tsx',
    'docs/theme.css',
  ]);

  const { markdown } = await mdxToMarkdown('<Demo src="./hero" />', join(root, 'page.mdx'), config);

  expect(markdown).toContain("import './theme.css'; import '@ui/button';");
  expect(markdown).toContain('.button {}');
  expect(markdown).not.toContain('workspace = true');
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

  const { markdown } = await mdxToMarkdown(value, path, config);
  expect(markdown).toBe(
    [
      '```tsx Plain/example.tsx',
      "export default 'plain';",
      '```',
      '',
      '```jsx Custom styles/custom.jsx',
      "export default 'custom';",
      '```',
      '',
    ].join('\n'),
  );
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
