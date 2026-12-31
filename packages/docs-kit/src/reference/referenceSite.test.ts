import { join } from 'node:path';
import * as React from 'react';
import * as ReactDOM from 'react-dom/server';
import { expect, it } from 'vitest';
import { parseFile } from '@mui/internal-typescript-api-extractor';
import { createPart } from './formatReference.js';
import { Reference } from '../../test/site/src/Reference.js';

const root = join(import.meta.dirname, '../../test/site');

it('renders the exported TypeScript signature with a site component', () => {
  const model = parseFile(
    join(root, 'price.ts'),
    { rootDir: root, types: [] },
    { typeOperatorOutput: 'syntaxOnly' },
  );

  const [entry] = model.exports;
  const data = createPart(entry, model.exports, new Map(), {}, { name: entry.name });

  expect(ReactDOM.renderToStaticMarkup(React.createElement(Reference, { data }))).toBe(
    '<code>formatPrice(cents: number): string</code>',
  );
});
