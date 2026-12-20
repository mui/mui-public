import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, it, expect } from 'vitest';
import { collectDemo, generate, mdxToMarkdown } from '../src/node.js';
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

it('publishes runnable source including imports shared across variants', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const page = join(root, 'src/app/button');
  const entry = join(page, 'demos/hero/tailwind');
  await mkdir(entry, { recursive: true });
  await writeFile(join(page, 'page.mdx'), '# Button\n\n<Demo src="./demos/hero" />');
  await writeFile(
    join(entry, 'index.tsx'),
    "import {Icon} from '../../icons';\nexport default function Button(){return <Icon/>;}",
  );
  await writeFile(join(page, 'demos/icons.tsx'), 'export function Icon(){return <svg/>;}');

  await generate({ root });
  const markdown = await readFile(join(root, 'public/button.md'), 'utf8');
  expect(markdown).toContain("import {Icon} from './icons'");
  expect(markdown).toContain('export function Icon()');
  expect(await readFile(join(root, 'public/llms.txt'), 'utf8')).toContain('[Button](/button.md)');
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

  const demo = await collectDemo(entry, root, {
    source: "export * from './shared'; import('./shared.ts');",
    onRead: (file) => inputs.push(file),
  });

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
  await writeFile(join(root, 'theme.css'), '.button {}');
  await writeFile(join(entry, 'index.tsx'), "import '@demo/theme.css'; import '@ui/button';");

  const { markdown } = await mdxToMarkdown('<Demo src="./hero" />', join(root, 'page.mdx'), {
    root,
  });

  expect(markdown).toContain("import './theme.css'; import '@ui/button';");
  expect(markdown).toContain('.button {}');
  expect(markdown).not.toContain('workspace = true');
});

it('keeps local names and rewrites shared imports after resolving collisions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const entry = join(root, 'demo/index.tsx');
  await mkdir(join(root, 'demo'));
  await mkdir(join(root, 'shared'));
  await writeFile(
    entry,
    "import '../shared/icon'; import './icon'; import '../_index.module.css';",
  );
  await writeFile(join(root, 'demo/icon.ts'), 'export default 1;');
  await writeFile(join(root, 'shared/icon.ts'), "export * from '../demo/icon';");
  await writeFile(join(root, '_index.module.css'), '.icon {}');

  const { files } = await collectDemo(entry, root);

  expect(files.map((file) => file.name)).toEqual([
    'index.tsx',
    'shared-icon.ts',
    'icon.ts',
    '_index.module.css',
  ]);
  expect(files[0].source).toBe(
    "import './shared-icon'; import './icon'; import './_index.module.css';",
  );
  expect(files[1].source).toBe("export * from './icon';");
});

it('uses a custom shared filename in Markdown and its imports', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  directories.push(root);
  const entry = join(root, 'hero/tailwind');
  await mkdir(entry, { recursive: true });
  await writeFile(join(root, 'index.module.css'), '.button {}');
  await writeFile(join(entry, 'index.tsx'), "import '../../index.module.css';");

  const { markdown } = await mdxToMarkdown('<Demo src="./hero" />', join(root, 'page.mdx'), {
    root,
    repoRoot: root,
    variants: {
      tailwind: { name: 'Tailwind', label: 'Tailwind CSS', markdownFirstFile: 'theme.module.css' },
    },
    sharedDemoFileName: (file) => (file === 'index.module.css' ? 'theme.module.css' : undefined),
  });

  expect(markdown).toContain("import './theme.module.css';");
  expect(markdown).toContain('/* theme.module.css */');
  expect(markdown.indexOf('/* theme.module.css */')).toBeLessThan(
    markdown.indexOf('/* index.tsx */'),
  );
});
