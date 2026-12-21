import { join } from 'node:path';
import { compile, evaluate } from '@mdx-js/mdx';
import * as runtime from 'react/jsx-runtime';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import remarkDocs from './remark.js';
import rehypeTypeLinks from './rehype.js';

it.each([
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
])('$name', async ({ first, second, queries }) => {
  const root = await createFixture({
    'hero/index.ts': 'export default {};',
    'basic/index.js': 'export default {};',
  });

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
  expect(output.match(/^import __docs.*$/gm)).toEqual([
    `import __docs0 from "./hero/index.ts${queries[0]}";`,
    `import __docs1 from "./basic/index.js${queries[1]}";`,
  ]);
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

it('imports references and wraps inline code in type links', async () => {
  const page = await compile(
    { path: '/site/page.mdx', value: '<Reference of="@site/ui" />\n\n`Button`' },
    {
      remarkPlugins: [[remarkDocs, { root: '/site', config: {} }]],
      rehypePlugins: [[rehypeTypeLinks, { root: '/site' }]],
    },
  );

  const output = String(page);

  expect(output.slice(0, output.indexOf('export default function MDXContent')))
    .toMatchInlineSnapshot(`
    "import {Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs} from "react/jsx-runtime";
    import __DocsTypeLink from "./docs-kit.config.mjs?links";
    export const {metadata} = {
      metadata: {}
    };
    import __docs0 from "./docs-kit.config.mjs?types=%40site%2Fui";
    function _createMdxContent(props) {
      const _components = {
        code: "code",
        p: "p",
        ...props.components
      }, {Reference} = _components;
      if (!Reference) _missingMdxReference("Reference", true);
      return _jsxs(_Fragment, {
        children: [_jsx(Reference, {
          of: "@site/ui",
          data: __docs0 && __docs0.parts["default"]
        }), "\\n", _jsx(_components.p, {
          children: _jsx(_components.code, {
            children: _jsx(__DocsTypeLink, {
              children: "Button"
            })
          })
        })]
      });
    }
    "
  `);
});

it('preserves explicit metadata and fills in the title from the page', async () => {
  const page = await evaluate(
    { path: 'page.mdx', value: 'export const metadata = { description: "Details" }\n\n# Button' },
    { ...runtime, remarkPlugins: [[remarkDocs, { config: {} }]] },
  );

  expect(page.metadata).toEqual({ title: 'Button', description: 'Details' });
});

it('supports top-level await in the config with Turbopack', async () => {
  vi.stubEnv('TURBOPACK', '1');
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });

  const root = await createFixture({
    'docs-kit.config.mjs': "export default await Promise.resolve({ titleSuffix: ' | Docs' });",
  });

  const page = await evaluate('# Button', { ...runtime, remarkPlugins: [[remarkDocs, { root }]] });

  expect(page.metadata).toEqual({ title: 'Button | Docs' });
});

it('compiles a page without a file path', async () => {
  const page = await evaluate('# Button', {
    ...runtime,
    remarkPlugins: [[remarkDocs, { config: {} }]],
  });

  expect(page.metadata).toEqual({ title: 'Button' });
});

it('reports that a relative demo needs an MDX file path', async () => {
  await expect(
    compile('<Demo src="./hero" />', { remarkPlugins: [[remarkDocs, { config: {} }]] }),
  ).rejects.toThrow('Demo needs an MDX file path to resolve its src');
});
