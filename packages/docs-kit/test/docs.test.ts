import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, it, expect } from 'vitest';
import { generate, mdxToMarkdown } from '../src/node.js';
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
