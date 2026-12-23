import { evaluate } from '@mdx-js/mdx';
import * as React from 'react';
import * as runtime from 'react/jsx-runtime';
import { expect, it } from 'vitest';
import type { CodeBlockProps } from '../src/index.js';
import { remarkDocs } from '../src/mdx.js';

async function codeBlocks(source: string, prehighlightCodeBlockCount: number) {
  const page = await evaluate(
    { value: source, path: 'page.mdx' },
    {
      ...runtime,
      remarkPlugins: [[remarkDocs, { config: { prehighlightCodeBlockCount } }]],
    },
  );

  const children = page.default({ components: { CodeBlock: 'pre' } }).props.children;

  return React.Children.toArray(children).flatMap((child) =>
    React.isValidElement<CodeBlockProps>(child) && child.type === 'pre' ? [child.props] : [],
  );
}

async function parseBlock(...lines: string[]) {
  const [{ source, marks }] = await codeBlocks(
    ['# Example', '', '```', ...lines, '```'].join('\n'),
    0,
  );

  return { source, marks };
}

it('applies standalone and trailing line highlights once', async () => {
  expect(await parseBlock('// @highlight', 'one', 'two', 'three /* @highlight */', 'four')).toEqual(
    { source: 'one\ntwo\nthree\nfour', marks: [{ line: 0 }, { line: 2 }] },
  );
});

it('includes both inline range boundaries and keeps the outer range active', async () => {
  expect(
    await parseBlock(
      'one // @highlight-start',
      '<!-- @highlight-start -->',
      'two',
      '<!-- @highlight-end -->',
      'three',
      'four // @highlight-end',
      'five',
    ),
  ).toEqual({
    source: 'one\ntwo\nthree\nfour\nfive',
    marks: [{ line: 0 }, { line: 1 }, { line: 2 }, { line: 3 }],
  });
});

it('@highlight-text marks every match in source order without highlighting the whole line', async () => {
  expect(
    await parseBlock(`open now open {/* @highlight-text 'now' "open" "open" */}`, 'open'),
  ).toEqual({
    source: 'open now open\nopen',
    marks: [
      { line: 0, start: 0, end: 4 },
      { line: 0, start: 5, end: 8 },
      { line: 0, start: 9, end: 13 },
    ],
  });
});

it('preserves escaped quotes and ignores empty or absent text matches', async () => {
  expect(
    await parseBlock(
      String.raw`// @highlight-text "" "a\"b" 'missing'`,
      String.raw`x a\"b`,
      '// @highlight-text unquoted',
      'unquoted',
    ),
  ).toEqual({ source: 'x a\\"b\nunquoted', marks: [{ line: 0, start: 2, end: 6 }] });
});

it('leaves unrelated comments and unknown directives in the source', async () => {
  expect(await parseBlock('// note', 'example // @highlight-other')).toEqual({
    source: '// note\nexample // @highlight-other',
    marks: [],
  });
});

it('removes lint comments and keeps highlights on their lines', async () => {
  expect(
    await parseBlock(
      "'use client'; // eslint-disable-line",
      '/* eslint-disable no-console,',
      '   no-alert */',
      '<div>',
      '  {/* prettier-ignore */}',
      '  {children} // @highlight',
      '</div>',
      '<!-- prettier-ignore -->',
      '// @ts-expect-error untyped',
      'load(/* @ts-ignore */ id);',
      '// see prettier-ignore',
    ),
  ).toEqual({
    source: [
      "'use client';",
      '<div>',
      '  {children}',
      '</div>',
      'load( id);',
      '// see prettier-ignore',
    ].join('\n'),
    marks: [{ line: 2 }],
  });
});

it.each([
  ['<Field.Root />;', '<Field.Root />'],
  ['<>\n  <Icon />\n</>;', '<>\n  <Icon />\n</>'],
  ['<Form\n  noValidate\n/>;', '<Form\n  noValidate\n/>'],
  ['const icon = <Icon />;', 'const icon = <Icon />;'],
  ['type Items = Array<Item>;', 'type Items = Array<Item>;'],
])('drops a trailing semicolon only after a JSX expression: %j', async (value, expected) => {
  const [{ source }] = await codeBlocks(`# Example\n\n\`\`\`tsx\n${value}\n\`\`\``, 0);

  expect(source).toBe(expected);
});

it('prehighlights marked blocks and defers later fences', async () => {
  const source = [
    '```tsx title="Dialog"',
    '// @highlight',
    '// @highlight-text "open"',
    '<Dialog.Root open />',
    '```',
    '',
    '```ts',
    'const n = 1;',
    '```',
  ].join('\n');

  const [first, second] = await codeBlocks(source, 1);

  expect(first.title).toBe('Dialog');
  expect(first.html).toMatchInlineSnapshot(
    `"<span class="dk-line"><span class="dk-jsx-bracket">&lt;</span><span class="dk-jsx">Dialog.Root </span><span class="dk-attribute"><mark class="dk-mark">open</mark> </span><span class="dk-jsx-bracket">/&gt;</span></span>"`,
  );
  expect(second.html).toBeUndefined();
});

it('emits independently themeable tokens', async () => {
  const source = [
    '```tsx',
    '<Dialog.Root open={true}><div tabIndex={1} /></Dialog.Root>',
    '```',
    '',
    '```tsx',
    '<User name={user.name} />',
    '```',
    '',
    '```jsx',
    '<p>Hello</p>',
    '```',
    '',
    '```html',
    '<p title="Hi">Hello</p>',
    '```',
    '',
    '```css',
    '.Popup { padding: 2rem; opacity: 1e-3; }',
    '```',
  ].join('\n');

  const blocks = await codeBlocks(source, 5);

  expect(blocks.map(({ html }) => html)).toMatchInlineSnapshot(`
    [
      "<span class="dk-jsx-bracket">&lt;</span><span class="dk-jsx">Dialog.Root </span><span class="dk-attribute">open</span><span class="dk-attr-equals">=</span><span class="dk-bracket">{</span><span class="dk-boolean">true</span><span class="dk-bracket">}</span><span class="dk-jsx-bracket">&gt;&lt;</span><span class="dk-tag">div </span><span class="dk-attribute">tabIndex</span><span class="dk-attr-equals">=</span><span class="dk-bracket">{</span><span class="dk-number">1</span><span class="dk-bracket">} </span><span class="dk-jsx-bracket">/&gt;&lt;/</span><span class="dk-jsx">Dialog.Root</span><span class="dk-jsx-bracket">&gt;</span>",
      "<span class="dk-jsx-bracket">&lt;</span><span class="dk-jsx">User </span><span class="dk-attribute">name</span><span class="dk-attr-equals">=</span><span class="dk-bracket">{</span><span class="dk-variable">user</span><span class="dk-delimiter">.</span><span class="dk-property">name</span><span class="dk-bracket">} </span><span class="dk-jsx-bracket">/&gt;</span>",
      "<span class="dk-jsx-bracket">&lt;</span><span class="dk-tag">p</span><span class="dk-jsx-bracket">&gt;</span><span class="dk-jsx-text">Hello</span><span class="dk-jsx-bracket">&lt;/</span><span class="dk-tag">p</span><span class="dk-jsx-bracket">&gt;</span>",
      "<span class="dk-html-bracket">&lt;</span><span class="dk-tag">p </span><span class="dk-attribute">title</span><span class="dk-attr-equals">=</span><span class="dk-string">"Hi"</span><span class="dk-html-bracket">&gt;</span>Hello<span class="dk-html-bracket">&lt;/</span><span class="dk-tag">p</span><span class="dk-html-bracket">&gt;</span>",
      "<span class="dk-selector">.Popup </span><span class="dk-bracket">{ </span><span class="dk-css-property">padding</span><span class="dk-delimiter">: </span><span class="dk-number">2</span><span class="dk-unit">rem</span><span class="dk-delimiter">; </span><span class="dk-css-property">opacity</span><span class="dk-delimiter">: </span><span class="dk-number">1e-3</span><span class="dk-delimiter">; </span><span class="dk-bracket">}</span>",
    ]
  `);
});
