import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import { CONFIG_FILE } from '../docsConfig.js';
import { generate } from '../node.js';
import type { ReferenceSnapshot } from '../reference/referenceTypes.js';
import apiReferenceLoader from './apiReferenceLoader.js';

async function loadTypes(page: string) {
  const root = await createFixture({
    [CONFIG_FILE]: 'export default {};',
    'button.mdx': page,
    'button.ts': [
      'export function Button(options: ButtonOptions) {}',
      'export namespace Button { export interface State { disabled: boolean } }',
      'export interface ButtonOptions { id: string }',
    ].join('\n'),
    'tsconfig.json': JSON.stringify({
      compilerOptions: { paths: { '@test/button': ['./button.ts'] }, types: [], noLib: true },
    }),
  });

  await generate({ root, pages: [{ file: 'button.mdx', url: '/button' }] }, { mode: 'types' });

  const output = await apiReferenceLoader.call(
    {
      resourcePath: join(root, CONFIG_FILE),
      resourceQuery: '?types=%40test%2Fbutton',
      getResolve: () => async () => false,
      cacheable() {},
      getOptions: () => ({ root }),
      addDependency() {},
      addMissingDependency() {},
    },
    '',
  );

  const { default: data }: { default: Pick<ReferenceSnapshot, 'parts'> } = await import(
    `data:text/javascript,${encodeURIComponent(output)}`
  );

  return Object.values(data.parts).map((part) => part.additionalTypes.map(({ name }) => name));
}

it('includes module types when a page has the only reference to a module', async () => {
  expect(await loadTypes('<Reference of="@test/button" />')).toEqual([
    ['Button.State', 'ButtonOptions'],
  ]);
});

it('leaves module types to the $additional reference', async () => {
  const page =
    '<Reference of="@test/button" />\n\n<Reference of="@test/button" part="$additional" />';

  expect(await loadTypes(page)).toEqual([['Button.State'], ['ButtonOptions']]);
});
