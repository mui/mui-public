import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as React from 'react';
import * as ReactDOM from 'react-dom/server';
import { expect, it } from 'vitest';
import type { ReferenceSnapshot } from '@mui/internal-docs-kit';
import { getTypesPath, referenceKey } from '@mui/internal-docs-kit/node';
import { parseFile } from '@mui/internal-typescript-api-extractor';
import { createTypeGenerator } from './createTypeGenerator.js';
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

it('resolves a site alias and saves its API description and link', async ({ onTestFinished }) => {
  const outputDir = await mkdtemp(join(tmpdir(), 'docs-kit-site-'));
  onTestFinished(() => rm(outputDir, { recursive: true, force: true }));

  const reference = {
    of: '@shop/price',
    name: 'formatPrice',
    url: '/price',
    anchor: 'api-reference',
  };

  const generator = createTypeGenerator({ root, outputDir, types: {}, references: [reference] });
  const { links } = await generator.generate();
  const file = getTypesPath(outputDir, reference.of);
  const snapshot: ReferenceSnapshot = JSON.parse(await readFile(file, 'utf8'));

  expect(snapshot.parts[referenceKey(reference.name)].description).toBe(
    'Formats a price in cents.',
  );
  expect(links.formatPrice).toBe('/price#api-reference');
});
