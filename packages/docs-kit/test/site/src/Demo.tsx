'use client';

import * as React from 'react';
import { useDemo } from '@mui/internal-docs-kit';
import type { DemoProps } from '@mui/internal-docs-kit';

export function Demo(props: DemoProps) {
  const { variant, file } = useDemo(props);

  return (
    <figure>
      {variant.live}
      <figcaption>{variant.label}</figcaption>
      <pre>{file.source}</pre>
    </figure>
  );
}
