import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compile } from '@mdx-js/mdx';
import { expect, it } from 'vitest';
import { remarkDocs } from '../src/mdx.js';
import { collectDemo, mdxToMarkdown, variantsFor } from '../src/node.js';
import { anchorForFile } from '../src/index.js';
import { createFixture } from './createFixture.js';
import { exportPage } from './exportPage.js';

async function collectFiles(files: Record<string, string>, entry: string) {
  const root = await createFixture(files);
  const demo = await collectDemo(join(root, entry), { root, repoRoot: root });

  return demo.files.map(({ name, source }) => ({ name, source }));
}

async function demoImports(root: string, value: string) {
  const page = await compile(
    { path: join(root, 'page.mdx'), value },
    { remarkPlugins: [[remarkDocs, { root, config: {} }]] },
  );

  return String(page).match(/^import __docs.*$/gm);
}

it('keeps shared file anchors stable', () => {
  expect(anchorForFile('hero', 'CssModules', 'useInvalidFeedback.ts')).toBe(
    'hero:css-modules:use-invalid-feedback.ts',
  );
  expect(anchorForFile('hero', 'CssModules', '_index.module.css')).toBe(
    'hero:css-modules:private-index.module.css',
  );
});

it('converts demos to Markdown including imports shared across variants', async () => {
  const root = await createFixture({
    'src/app/button/page.mdx': '# Button\n\n<Demo src="./demos/hero" />',
    'src/app/button/demos/hero/index.ts':
      "import Button from './tailwind'; export default { Button };",
    'src/app/button/demos/hero/tailwind/index.tsx':
      "import {Icon} from '../../icons';\nexport default function Button(){return <Icon/>;}",
    'src/app/button/demos/icons.tsx': 'export function Icon(){return <svg/>;}',
  });

  const markdown = await exportPage(
    { root, pages: [{ file: 'src/app/button/page.mdx', url: '/button' }] },
    '/button',
  );

  expect(markdown).toMatchInlineSnapshot(`
    "# Button

    \`\`\`tsx index.tsx
    import {Icon} from './icons';
    export default function Button(){return <Icon/>;}
    \`\`\`

    \`\`\`tsx icons.tsx
    export function Icon(){return <svg/>;}
    \`\`\`
    "
  `);
});

it('rejects unregistered components with the MDX location', async () => {
  await expect(mdxToMarkdown('# Button\n\n<Example />', 'button.mdx')).rejects.toThrow(
    'button.mdx:3: Unknown component: Example',
  );
});

it('closes the fence right after a demo file that ends with a newline', async () => {
  const root = await createFixture({
    'hero/index.ts': "import Example from './example'; export default { Example };",
    'hero/example.tsx': 'export default 1;\n',
  });

  const { markdown } = await mdxToMarkdown('<Demo src="./hero" />', join(root, 'page.mdx'), {
    root,
  });

  expect(markdown).toBe('```tsx example.tsx\nexport default 1;\n```\n');
});

it('removes markers from demo files and keeps their lines', async () => {
  const root = await createFixture({
    'index.tsx':
      "import './index.css';\n// @focus-start\n// @highlight\nexport default 1;\n// @focus-end\n",
    'index.css': '/* @highlight-start */\n.a {}\n/* @highlight-end */\n',
  });

  const { files } = await collectDemo(join(root, 'index.tsx'), { root, repoRoot: root });

  expect(files).toMatchObject([
    {
      source: "import './index.css';\nexport default 1;\n",
      marks: [{ line: 1 }],
      focus: { line: 1, count: 1 },
    },
    { source: '.a {}\n', marks: [{ line: 0 }] },
  ]);
});

it('removes markers from code blocks in Markdown', async () => {
  const { markdown } = await mdxToMarkdown('```ts\n// @highlight\nopen();\n```', 'page.mdx');

  expect(markdown).toBe('```ts\nopen();\n```\n');
});

it('names the demo file with an invalid focus region', async () => {
  const root = await createFixture({ 'index.tsx': '// @focus-start\nexport default 1;' });

  await expect(collectDemo(join(root, 'index.tsx'), { root, repoRoot: root })).rejects.toThrow(
    'index.tsx: Expected one @focus region',
  );
});

it('uses the supplied entry and visits shared and circular imports once', async () => {
  const root = await createFixture({
    'index.tsx': 'export default null;',
    'shared.ts': "import './index';",
  });

  const inputs: string[] = [];

  const demo = await collectDemo(
    join(root, 'index.tsx'),
    { root, repoRoot: root },
    {
      source: "export * from './shared'; import('./shared.ts');",
      onRead: (file) => inputs.push(file),
    },
  );

  expect(inputs).toEqual([join(root, 'shared.ts')]);
  expect(demo.files.map((file) => file.name)).toEqual(['index.tsx', 'shared.ts']);
});

it('lists an import the bundler cannot resolve as a dependency', async () => {
  const root = await createFixture({ 'index.tsx': "import * as React from 'react';" });

  const demo = await collectDemo(
    join(root, 'index.tsx'),
    { root, repoRoot: root },
    { resolve: (_, request) => Promise.reject(new Error(`Unable to resolve ${request}`)) },
  );

  expect(demo.dependencies).toEqual(['react']);
});

it('includes site aliases in Markdown and preserves workspace imports', async () => {
  const repoRoot = await createFixture({
    'docs/tsconfig.json': JSON.stringify({
      compilerOptions: { paths: { '@demo/*': ['./*'], '@ui/button': ['../button.ts'] } },
    }),
    'button.ts': 'export const workspace = true;',
    'docs/hero/index.ts': "import Demo from '@demo/hero/tailwind'; export default { Demo };",
    'docs/theme.css': '.button {}',
    'docs/hero/tailwind/index.tsx': "import '@demo/theme.css'; import '@ui/button';",
  });

  const root = join(repoRoot, 'docs');
  const config = { root, repoRoot };
  const { files } = await collectDemo(join(root, 'hero/tailwind/index.tsx'), config);

  expect(files.map((file) => file.path)).toEqual([
    'docs/hero/tailwind/index.tsx',
    'docs/theme.css',
  ]);

  const { markdown } = await mdxToMarkdown('<Demo src="./hero" />', join(root, 'page.mdx'), config);

  expect(markdown).toMatchInlineSnapshot(`
    "\`\`\`tsx index.tsx
    import './theme.css'; import '@ui/button';
    \`\`\`

    \`\`\`css theme.css
    .button {}
    \`\`\`
    "
  `);
});

it('keeps local paths when a shared filename collides', async () => {
  const files = await collectFiles(
    {
      'demo/index.tsx': "import '../shared/icon'; import './icon';",
      'demo/icon.ts': 'export default 1;',
      'shared/icon.ts': "export * from '../demo/icon';",
    },
    'demo/index.tsx',
  );

  expect(files).toMatchInlineSnapshot(`
    [
      {
        "name": "index.tsx",
        "source": "import './shared/icon'; import './icon';",
      },
      {
        "name": "shared/icon.ts",
        "source": "export * from '../icon';",
      },
      {
        "name": "icon.ts",
        "source": "export default 1;",
      },
    ]
  `);
});

it('tells a shared module apart from a local one with another extension', async () => {
  const files = await collectFiles(
    {
      'demo/index.tsx': "import './Button'; import '../shared/Button';",
      'demo/Button.tsx': 'export default 1;',
      'shared/Button.ts': 'export default 2;',
    },
    'demo/index.tsx',
  );

  expect(files[0].source).toBe("import './Button'; import './shared/Button';");
});

it('leaves binary files out of a demo', async () => {
  const root = await createFixture({ 'index.tsx': "import './logo.png'; import './icon.svg';" });
  await writeFile(join(root, 'logo.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  await writeFile(join(root, 'icon.svg'), '<svg />');

  const { files } = await collectDemo(join(root, 'index.tsx'), { root, repoRoot: root });

  expect(files.map((file) => file.name)).toEqual(['index.tsx', 'icon.svg']);
});

it('keeps nested files and directory imports while handling underscore indexes', async () => {
  const files = await collectFiles(
    {
      'demo/index.tsx':
        "import './utils'; import './utils/style.css'; import './index.module.css'; import '../_index.module.css'; import '../_index.ts';",
      'demo/utils/index.ts': 'export default 1;',
      'demo/utils/style.css': '.utility {}',
      'demo/index.module.css': '.local {}',
      '_index.module.css': '.shared {}',
      '_index.ts': 'export default 2;',
    },
    'demo/index.tsx',
  );

  expect(files).toMatchInlineSnapshot(`
    [
      {
        "name": "index.tsx",
        "source": "import './utils'; import './utils/style.css'; import './index.module.css'; import './_index.module.css'; import './index.ts';",
      },
      {
        "name": "utils/index.ts",
        "source": "export default 1;",
      },
      {
        "name": "utils/style.css",
        "source": ".utility {}",
      },
      {
        "name": "index.module.css",
        "source": ".local {}",
      },
      {
        "name": "_index.module.css",
        "source": ".shared {}",
      },
      {
        "name": "index.ts",
        "source": "export default 2;",
      },
    ]
  `);
});

it.each(['mts', 'mjs'])('includes and rewrites shared imports from a .%s variant', async (ext) => {
  const files = await collectFiles(
    {
      [`demo/example.${ext}`]: "export { default } from '../helper.js';",
      'helper.js': 'export default 42;',
    },
    `demo/example.${ext}`,
  );

  expect(files).toEqual([
    { name: `example.${ext}`, source: "export { default } from './helper.js';" },
    { name: 'helper.js', source: 'export default 42;' },
  ]);
});

it.each(['ts', 'tsx', 'js', 'jsx', 'mts', 'mjs'])('resolves variants in index.%s', async (ext) => {
  const root = await createFixture({
    'hero/example.tsx': "export default 'plain';",
    'hero/custom.jsx': "export default 'custom';",
    [`hero/index.${ext}`]: [
      "import Custom from './custom';",
      "import Example from './example';",
      "throw new Error('never execute the index');",
      'export default { Plain: Example, Custom };',
    ].join('\n'),
  });

  const demo = join(root, 'hero');

  const config = {
    root,
    variants: { Custom: { label: 'Custom styles' }, Other: { label: 'Unused' } },
  };

  expect(await variantsFor(demo, config)).toEqual([
    { name: 'Plain', label: 'Plain', entry: join(demo, 'example.tsx') },
    { name: 'Custom', label: 'Custom styles', entry: join(demo, 'custom.jsx') },
  ]);
  expect(await demoImports(root, '<Demo src="./hero" />')).toEqual([
    `import __docs0 from "./hero/index.${ext}?variants&eager";`,
  ]);

  const { markdown } = await mdxToMarkdown('<Demo src="./hero" />', join(root, 'page.mdx'), config);

  expect(markdown).toMatchInlineSnapshot(`
    "\`\`\`tsx Plain/example.tsx
    export default 'plain';
    \`\`\`

    \`\`\`jsx Custom styles/custom.jsx
    export default 'custom';
    \`\`\`
    "
  `);
});

it.each([
  ['hero', 'hero.ts', 'Price'],
  ['hero.ts', 'hero.ts', 'Price'],
  ['hero/', 'hero/index.ts', 'Basic'],
  ['hero/index.ts', 'hero/index.ts', 'Basic'],
])('resolves ./%s to %s in MDX and Node', async (src, entry, name) => {
  const root = await createFixture({
    'hero/Price.tsx': 'export default null;',
    'hero.ts': "import Price from './hero/Price'; export default { Price };",
    'hero/index.ts': "import Basic from './Price'; export default { Basic };",
  });

  expect(await demoImports(root, `<Demo src="./${src}" />`)).toEqual([
    `import __docs0 from "./${entry}?variants&eager";`,
  ]);

  const variants = [{ name, label: name, entry: join(root, 'hero/Price.tsx') }];
  expect(await variantsFor(join(root, src), {})).toEqual(variants);
  expect(await variantsFor(src, { root })).toEqual(variants);
});

it('removes lint comments after rewriting imports', async () => {
  const files = await collectFiles(
    {
      'hero/index.tsx': [
        '/* eslint-disable no-console */',
        '// @ts-ignore',
        "import { log } from '../log';",
        'log(); // eslint-disable-line',
      ].join('\n'),
      'log.ts': 'export const log = console.log;',
    },
    'hero/index.tsx',
  );

  expect(files[0].source).toBe("import { log } from './log';\nlog();");
});

it('requires a docs root for relative demo paths', async () => {
  await expect(variantsFor('./hero.ts', {})).rejects.toThrow('requires an absolute config.root');
});

it('reports a variant without a default import at the demo index', async () => {
  const root = await createFixture({
    'index.ts': "import { Example } from './example'; export default { Example };",
  });

  await expect(variantsFor(root, {})).rejects.toThrow(
    `${join(root, 'index.ts')}: Expected a default import for "Example"`,
  );
});
