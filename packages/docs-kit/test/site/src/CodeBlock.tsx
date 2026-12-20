'use client';

import * as React from 'react';
import { useCodeBlock } from '@mui/internal-docs-kit';
import type { CodeBlockProps } from '@mui/internal-docs-kit';

export function CodeBlock(props: CodeBlockProps) {
  const { ref, source, html } = useCodeBlock(props);

  if (html === undefined) {
    return <pre ref={ref}>{source}</pre>;
  }

  // eslint-disable-next-line react/no-danger -- Docs Kit escapes the source before highlighting.
  return <pre ref={ref} dangerouslySetInnerHTML={{ __html: html }} />;
}
