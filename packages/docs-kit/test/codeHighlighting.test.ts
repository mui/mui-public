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
