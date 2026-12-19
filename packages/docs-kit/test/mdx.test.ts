import { evaluate } from '@mdx-js/mdx';
import * as React from 'react';
import * as runtime from 'react/jsx-runtime';
import { expect, it } from 'vitest';
import type { CodeBlockProps } from '../src/index.js';
import { remarkDocs } from '../src/mdx.js';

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

  const page = await evaluate(
    { value: source, path: 'page.mdx' },
    {
      ...runtime,
      remarkPlugins: [[remarkDocs, { config: { eagerCodeBlocks: 1 } }]],
    },
  );

  const children = page.default({ components: { CodeBlock: 'pre' } }).props.children;

  const [first, second] = React.Children.toArray(children).flatMap((child) =>
    React.isValidElement<CodeBlockProps>(child) && child.type === 'pre' ? [child.props] : [],
  );

  expect(first.title).toBe('Dialog');
  expect(first.source).toBe('<Dialog.Root open />');
  expect(first.html).toContain('&lt;');
  expect(first.html).toContain('class="dk-m"');
  expect(first.html).toContain('class="dk-h"');
  expect(second.marks).toEqual([{ line: 0 }, { line: 1 }]);
  expect(second.html).toBeUndefined();
});
