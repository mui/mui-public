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
  const source = ['# Example', '', '```', ...lines, '```'].join('\n');
  const [block] = await codeBlocks(source, 0);

  return block;
}

it('applies standalone and trailing line highlights once', async () => {
  const block = await parseBlock('// @highlight', 'one', 'two', 'three /* @highlight */', 'four');

  expect(block.source).toBe('one\ntwo\nthree\nfour');
  expect(block.marks).toEqual([{ line: 0 }, { line: 2 }]);
});

it('includes both inline range boundaries and keeps the outer range active', async () => {
  const block = await parseBlock(
    'one // @highlight-start',
    '<!-- @highlight-start -->',
    'two',
    '<!-- @highlight-end -->',
    'three',
    'four // @highlight-end',
    'five',
  );

  expect(block.source).toBe('one\ntwo\nthree\nfour\nfive');
  expect(block.marks).toEqual([{ line: 0 }, { line: 1 }, { line: 2 }, { line: 3 }]);
});

it('@highlight-text marks every match in source order without highlighting the whole line', async () => {
  const block = await parseBlock(
    `open now open {/* @highlight-text 'now' "open" "open" */}`,
    'open',
  );

  expect(block.source).toBe('open now open\nopen');
  expect(block.marks).toEqual([
    { line: 0, start: 0, end: 4 },
    { line: 0, start: 5, end: 8 },
    { line: 0, start: 9, end: 13 },
  ]);
});

it('preserves escaped quotes and ignores empty or absent text matches', async () => {
  const block = await parseBlock(
    String.raw`// @highlight-text "" "a\"b" 'missing'`,
    String.raw`x a\"b`,
    '// @highlight-text unquoted',
    'unquoted',
  );

  expect(block.source).toBe('x a\\"b\nunquoted');
  expect(block.marks).toEqual([{ line: 0, start: 2, end: 6 }]);
});

it('leaves unrelated comments and unknown directives in the source', async () => {
  const block = await parseBlock('// note', 'example // @highlight-other');

  expect(block.source).toBe('// note\nexample // @highlight-other');
  expect(block.marks).toEqual([]);
});

it('combines highlights, escapes source and defers later fences', async () => {
  const source = [
    '# Example',
    '',
    '```tsx title="Dialog"',
    '// @highlight',
    '// @highlight-text "open"',
    '<Dialog.Root open />',
    '```',
    '',
    '```ts',
    '// @highlight-start',
    'const n = 1;',
    'const m = 2;',
    '// @highlight-end',
    '```',
  ].join('\n');

  const [first, second] = await codeBlocks(source, 1);

  expect(first.title).toBe('Dialog');
  expect(first.source).toBe('<Dialog.Root open />');
  expect(first.marks).toEqual([{ line: 0 }, { line: 0, start: 13, end: 17 }]);
  expect(first.html).toContain('&lt;');
  expect(first.html).toContain('class="dk-mark"');
  expect(first.html).toContain('class="dk-line"');
  expect(second.marks).toEqual([{ line: 0 }, { line: 1 }]);
  expect(second.html).toBeUndefined();
});

it('keeps independently themeable tokens distinct', async () => {
  const source = [
    '```tsx',
    '<Dialog.Root open={true}><div tabIndex={1} /></Dialog.Root>',
    '```',
    '',
    '```css',
    '.Popup { padding: 2rem; opacity: 1e-3; }',
    '```',
  ].join('\n');

  const [tsx, css] = await codeBlocks(source, 2);

  expect(tsx.html).toContain('<span class="dk-jsx">Dialog.Root');
  expect(tsx.html).toContain('<span class="dk-boolean">true</span>');
  expect(tsx.html).toContain('<span class="dk-number">1</span>');
  expect(tsx.html).toContain('<span class="dk-tag">div');
  expect(css.html).toContain('<span class="dk-selector">.Popup');
  expect(css.html).toContain('<span class="dk-number">2</span><span class="dk-unit">rem</span>');
  expect(css.html).toContain('<span class="dk-number">1e-3</span>');
});

it('separates HTML and JSX tag brackets, JSX text and expression punctuation', async () => {
  const source = [
    '```html',
    '<p title="Hi">Hello</p>',
    '```',
    '',
    '```jsx',
    '<p>Hello</p>',
    '```',
    '',
    '```tsx',
    '<User name={user.name} />',
    '```',
  ].join('\n');

  const [html, jsx, tsx] = await codeBlocks(source, 3);

  expect(html.html).toContain('<span class="dk-html-bracket">&lt;</span>');
  expect(html.html).toContain('<span class="dk-attr-equals">=</span>');
  expect(jsx.html).toContain('<span class="dk-jsx-bracket">&lt;/</span>');
  expect(jsx.html).toContain('<span class="dk-jsx-text">Hello</span>');
  expect(tsx.html).toContain('<span class="dk-attr-equals">=</span>');
  expect(tsx.html).toContain('<span class="dk-bracket">{</span>');
  expect(tsx.html).toContain('<span class="dk-delimiter">.</span>');
});
