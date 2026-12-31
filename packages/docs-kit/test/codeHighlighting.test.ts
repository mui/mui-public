import { evaluate } from '@mdx-js/mdx';
import * as React from 'react';
import * as runtime from 'react/jsx-runtime';
import { expect, it } from 'vitest';
import { highlightCode } from '@mui/internal-docs-kit/highlight';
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
  const [{ source, marks, focus }] = await codeBlocks(
    ['# Example', '', '```', ...lines, '```'].join('\n'),
    0,
  );

  return { source, marks, focus };
}

it('marks the next line or a range in every comment style', async () => {
  expect(
    await parseBlock(
      '// @highlight',
      'one',
      '  {/* @highlight-start */}',
      '// @highlight',
      'two',
      'three',
      '  {/* @highlight-end */}',
      '/** @highlight */',
      'four',
      '<!-- @highlight -->',
      'five',
      'six',
    ),
  ).toEqual({
    source: 'one\ntwo\nthree\nfour\nfive\nsix',
    marks: [{ line: 0 }, { line: 1 }, { line: 2 }, { line: 3 }, { line: 4 }],
  });
});

it('reports the focused lines without counting markers', async () => {
  expect(
    await parseBlock(
      'one',
      '// @focus-start',
      'two',
      '// @highlight',
      'three',
      '// @focus-end',
      'four',
    ),
  ).toEqual({
    source: 'one\ntwo\nthree\nfour',
    marks: [{ line: 2 }],
    focus: { line: 1, count: 2 },
  });

  expect(await parseBlock('one', '// @focus', 'two', 'three')).toEqual({
    source: 'one\ntwo\nthree',
    marks: [],
    focus: { line: 1, count: 1 },
  });
});

it.each([
  [['// @focus-start', 'one']],
  [['one', '// @focus-end']],
  [['// @focus', 'one', '// @focus', 'two']],
])('rejects focus markers that do not form one region: %j', async (lines) => {
  await expect(parseBlock(...lines)).rejects.toThrow('Expected one @focus region');
});

it.each([
  [['// @highlight-start', 'one']],
  [['one', '// @highlight-end']],
  [['// @highlight-start', 'one', '// @highlight-start', 'two', '// @highlight-end']],
  [['one', '// @highlight']],
])('rejects highlight markers without a matching line or range: %j', async (lines) => {
  await expect(parseBlock(...lines)).rejects.toThrow('Unmatched @highlight');
});

it('@highlight-text marks every match in source order without highlighting the whole line', async () => {
  expect(
    await parseBlock(`{/* @highlight-text 'now' "open" "open" */}`, 'open now open', 'open'),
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
    await parseBlock(String.raw`// @highlight-text "" "a\"b" 'missing'`, String.raw`x a\"b`),
  ).toEqual({ source: 'x a\\"b', marks: [{ line: 0, start: 2, end: 6 }] });
});

it('leaves everything but a marker on its own line in the source', async () => {
  const lines = [
    '// note',
    '// @highlight-other',
    '// @focus-start @padding 2',
    '/* @highlight */ one',
    'two // @highlight',
  ];

  expect(await parseBlock(...lines)).toEqual({ source: lines.join('\n'), marks: [] });
});

it('removes lint comments and keeps highlights on their lines', async () => {
  expect(
    await parseBlock(
      "'use client'; // eslint-disable-line",
      '/* eslint-disable no-console,',
      '   no-alert */',
      '<div>',
      '  {/* prettier-ignore */}',
      '  {/* @highlight */}',
      '  {children}',
      '</div>',
      '<!-- prettier-ignore -->',
      '// @ts-expect-error untyped',
      'load(/* @ts-ignore */ id);',
      '// eslint-disable-next-line no-console',
      '/* eslint-enable */',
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

it('keeps code that only resembles a lint comment', async () => {
  const lines = ['// eslint-disabled rules', 'format({/* prettier-ignore */}, id);'];

  expect(await parseBlock(...lines)).toMatchObject({
    source: [lines[0], 'format({}, id);'].join('\n'),
  });

  const diff = '-// @ts-expect-error\n-open();\n+open(id);';
  const [{ source }] = await codeBlocks(`# Example\n\n\`\`\`diff\n${diff}\n\`\`\``, 0);

  expect(source).toBe(diff);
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
    `"<span class="dk-line">&lt;<span class="dk-jsx">Dialog.Root </span><span class="dk-attribute"><mark class="dk-mark">open</mark> </span>/&gt;</span>"`,
  );
  expect(second.html).toBeUndefined();
});

it('wraps only tokens that have a color', async () => {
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
      "&lt;<span class="dk-jsx">Dialog.Root </span><span class="dk-attribute">open</span><span class="dk-attr-equals">=</span>{<span class="dk-boolean">true</span>}&gt;&lt;<span class="dk-tag">div </span><span class="dk-attribute">tabIndex</span><span class="dk-attr-equals">=</span>{<span class="dk-number">1</span>} /&gt;&lt;/<span class="dk-jsx">Dialog.Root</span>&gt;",
      "&lt;<span class="dk-jsx">User </span><span class="dk-attribute">name</span><span class="dk-attr-equals">=</span>{<span class="dk-variable">user</span>.<span class="dk-property">name</span>} /&gt;",
      "&lt;<span class="dk-tag">p</span>&gt;Hello&lt;/<span class="dk-tag">p</span>&gt;",
      "&lt;<span class="dk-tag">p </span><span class="dk-attribute">title</span><span class="dk-attr-equals">=</span><span class="dk-string">"Hi"</span>&gt;Hello&lt;/<span class="dk-tag">p</span>&gt;",
      "<span class="dk-selector">.Popup </span>{ padding: <span class="dk-number">2</span><span class="dk-unit">rem</span>; opacity: <span class="dk-number">1e-3</span>; }",
    ]
  `);
});

it('highlights code outside MDX', async () => {
  expect(await highlightCode({ source: '<Item value="a" />', language: 'tsx' })).toBe(
    '&lt;<span class="dk-jsx">Item </span><span class="dk-attribute">value</span><span class="dk-attr-equals">=</span><span class="dk-string">"a" </span>/&gt;',
  );
});

it('keeps the line break inside a highlighted line, so that it can fill the row', async () => {
  const lines = ['one', 'two', '', 'three'];
  const marks = [{ line: 0 }, { line: 2 }, { line: 3 }];

  expect(await highlightCode({ source: lines.join('\n'), language: 'txt', marks })).toBe(
    [
      '<span class="dk-line">one\n</span>',
      'two\n',
      '<span class="dk-line">\n</span>',
      '<span class="dk-line">three</span>',
    ].join(''),
  );
});

it('highlights the code inside a diff', async () => {
  const source = [
    '```diff',
    ' <Menu',
    '-  title={`',
    '+  label="a"',
    ' />',
    '```',
    '',
    '```diff lang="css"',
    '-.a { gap: 1px; }',
    '```',
  ].join('\n');

  const [tsx, css] = await codeBlocks(source, 2);

  expect(tsx.html).toMatchInlineSnapshot(`
    " &lt;<span class="dk-jsx">Menu</span>
    <span class="dk-removed">-<span class="dk-jsx">  </span><span class="dk-attribute">title</span><span class="dk-attr-equals">=</span>{<span class="dk-string">\`</span>
    </span><span class="dk-added">+<span class="dk-jsx">  </span><span class="dk-attribute">label</span><span class="dk-attr-equals">=</span><span class="dk-string">"a"</span>
    </span> /&gt;"
  `);
  expect(css.html).toMatchInlineSnapshot(
    `"<span class="dk-removed">-<span class="dk-selector">.a </span>{ gap: <span class="dk-number">1</span><span class="dk-unit">px</span>; }</span>"`,
  );
});
