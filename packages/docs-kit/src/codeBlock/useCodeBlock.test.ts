// @vitest-environment jsdom

import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { useCodeBlock } from './useCodeBlock.js';
import type { CodeBlockProps } from './useCodeBlock.js';

class VisibleObserver {
  constructor(private onChange: (entries: { isIntersecting: boolean }[]) => void) {}

  observe() {
    this.onChange([{ isIntersecting: true }]);
  }

  disconnect() {}
}

// oxlint-disable-next-line landmines-testing/no-test-doubles -- jsdom has no IntersectionObserver.
Reflect.set(globalThis, 'IntersectionObserver', VisibleObserver);

it('stays highlighted when the page renders again and follows marker edits', async () => {
  const outputs: (string | undefined)[] = [];

  function CodeBlock(props: CodeBlockProps) {
    const { ref, html } = useCodeBlock(props);
    outputs.push(html);

    return React.createElement('pre', { ref });
  }

  const renderPage = (marks: CodeBlockProps['marks']) =>
    React.createElement(CodeBlock, { source: 'const n = 1;', language: 'ts', marks });

  const root = ReactDOMClient.createRoot(document.createElement('div'));
  onTestFinished(() => root.unmount());

  root.render(renderPage([]));
  await vi.waitFor(() => expect(outputs.at(-1)).toBeDefined());
  outputs.length = 0;

  ReactDOM.flushSync(() => root.render(renderPage([{ line: 0 }])));

  expect(outputs[0]).toContain('dk-keyword');
  await vi.waitFor(() => expect(outputs.at(-1)).toContain('dk-line'));
});
