import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import { createTypeGenerator } from './createTypeGenerator.js';
import { getTypesPath } from './snapshotKeys.js';

function tsconfig(paths: Record<string, string[]>) {
  return JSON.stringify({
    compilerOptions: { module: 'esnext', moduleResolution: 'bundler', paths, types: [] },
  });
}

it('keeps module names local and preserves linked documentation across edits', async () => {
  const of = '@test/merge';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ '@test/*': ['./*'] }),
    'ui.ts':
      'export function Input() {}\nexport namespace Input { export interface Props { text: string } }',
    'merge.ts': [
      'type InputProps = { value: string };',
      'export function merge(value: string) { return value; }',
      '/** Calls {@link merge} with {@link hidden}. */',
      'export function mergeAll(props: InputProps[]) { return props; }',
    ].join('\n'),
  });

  const references = [
    { of, name: 'merge' },
    { of, name: 'mergeAll' },
  ];

  const generator = createTypeGenerator({ root, references, types: {} });
  const initial = await generator.generate();

  const updated = await generator.generate(
    [],
    [...references, { of: '@test/ui', name: 'Input', url: '/input' }],
  );

  const { mergeAll } = updated.modules[of].parts;

  expect(mergeAll).toEqual(initial.modules[of].parts.mergeAll);
  expect(mergeAll).toMatchInlineSnapshot(`
    {
      "additionalTypes": [],
      "aliases": [
        "mergeAll",
      ],
      "description": "Calls [\`merge\`](#merge) with \`hidden\`.",
      "kind": "function",
      "links": {},
      "name": "mergeAll",
      "signatures": [
        {
          "expandedProperties": undefined,
          "expandedTypeName": undefined,
          "parameters": [
            {
              "defaultValue": undefined,
              "description": "",
              "detailedType": undefined,
              "example": undefined,
              "id": "mergeAll-props",
              "isStatic": undefined,
              "name": "props",
              "optional": false,
              "readonly": undefined,
              "see": undefined,
              "type": "InputProps[]",
            },
          ],
          "returnValue": {
            "properties": undefined,
            "type": "InputProps[]",
          },
        },
      ],
    }
  `);
});

it('omits @ignore exports from snapshots and rejects explicit references to them', async () => {
  const of = '@shop/price';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./price.ts'] }),
    'price.ts': [
      'export function formatPrice() {}',
      'export function parsePrice() {}',
      '/** @ignore */',
      'export function roundPrice() {}',
      '/** @ignore */',
      'export type InternalPrice = number;',
    ].join('\n'),
  });

  const generator = createTypeGenerator({ root, types: {} });
  const { modules } = await generator.generate([], [{ of, name: 'formatPrice' }]);

  expect(Object.keys(modules[of].extras)).toEqual(['parsePrice']);
  expect(modules[of].additionalTypes).toEqual([]);

  await expect(generator.generate([], [{ of, name: 'roundPrice' }])).rejects.toThrow(
    'no documented export for "roundPrice"',
  );
});

it('formats API rows and keeps module types separate from the default export', async () => {
  const of = '@test/actions';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./actions.ts'] }),
    'actions.ts': [
      'type Keys = { first: string; last: number };',
      'declare namespace JSX { interface IntrinsicElements { p: string; div: string } }',
      'export interface Subset extends Omit<Keys, "first"> {}',
      'type Group = { name: string };',
      "type Order = 'asc' | 'desc';",
      'type Callback<T> = (value: T) => void;',
      'export type Options = {',
      '  /** Sort key.\n   * @see https://www.example.com/keys\n   * @see Keys\n   */',
      '  sort: keyof Keys;',
      '  tag: keyof JSX.IntrinsicElements;',
      '  subset: Omit<Keys, "last">;',
      '  items: Group[] | { text: string }[];',
      '  onChange: Callback<string>;',
      '  /** Sort order.\n   * @default asc\n   * @deprecated\n   */',
      '  order: Order;',
      '};',
      'type Result<T> = { enabled: T };',
      'export declare function run<T extends {}>(options: Options): Result<T>;',
    ].join('\n'),
  });

  const generator = createTypeGenerator({ root, types: {}, references: [{ of }] });
  const { modules } = await generator.generate();

  expect(modules[of]).toMatchSnapshot();
});

it('updates through a transitive JSDoc edit and leaves unchanged snapshots untouched', async () => {
  const shared = (description: string) =>
    `/** ${description} */\nexport function open() { return true; }\n`;

  const root = await createFixture({
    'tsconfig.json': tsconfig({ '@test/*': ['./*'] }),
    'entry.ts': [
      "export { open } from './shared';",
      "export type Values<T extends string = 'a'> = T[];",
      'export type Result<T> = T extends true ? number : string;',
      "export type Action = { reason: 'open' } | { reason: 'close' };",
    ].join('\n'),
    'other.ts': 'export function close() { return false; }',
    'shared.ts': shared('Open the dialog.'),
  });

  const outputDir = join(root, 'generated');
  const references = [{ of: '@test/entry' }, { of: '@test/other' }];
  const generator = createTypeGenerator({ root, outputDir, references, types: {} });
  const entry = getTypesPath(outputDir, '@test/entry');
  const other = getTypesPath(outputDir, '@test/other');

  await generator.generate();
  const initial = await readFile(entry, 'utf8');
  const original = await stat(other);

  expect(JSON.parse(initial)).toMatchSnapshot();

  await writeFile(join(root, 'shared.ts'), shared('Open the modal.'));
  await generator.generate([join(root, 'shared.ts')]);

  expect(await readFile(entry, 'utf8')).toBe(
    initial.replace('Open the dialog.', 'Open the modal.'),
  );
  expect((await stat(other)).mtimeMs).toBe(original.mtimeMs);
});

it('keeps namespace names unless the site supplies an export formatter', async () => {
  const of = '@test/preview';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./index.ts'] }),
    'index.ts': "export * as ImagePreview from './image';",
    'image.ts': 'export function open() { return true; }',
  });

  const input = { root, outputDir: join(root, 'generated'), references: [{ of, part: 'open' }] };
  const original = await createTypeGenerator({ ...input, types: {} }).generate();

  expect(original.modules[of].parts.open.name).toBe('ImagePreview.open');

  const renamed = await createTypeGenerator({
    ...input,
    references: [{ of, name: 'Image', part: 'open' }],
    types: { formatExportName: (name) => name.replace('ImagePreview.', 'Image.') },
  }).generate();

  expect(renamed.modules[of].parts['Image.open'].name).toBe('Image.open');
});

it('preserves public names and expands aliases in reference details', async () => {
  const of = '@test/ui';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./ui.ts'] }),
    'ui.ts': [
      "type Align = 'start' | 'end';",
      'interface Options { z?: Align; a: string }',
      'export type { Options as PublicOptions };',
      'export function configure(options: Options) { return options; }',
      'export function select<T extends PublicValue>(',
      '  /** @type List<T> | undefined */',
      '  data: T[],',
      '): T { return data[0]; }',
      'export type PublicValue = number | string;',
    ].join('\n'),
  });

  const references = ['configure', 'select'].map((name) => ({ of, name }));
  const { modules } = await createTypeGenerator({ root, types: {}, references }).generate();

  expect(modules[of].parts).toMatchSnapshot();
});

it('shows the values of undocumented unions in declarations', async () => {
  const of = '@test/popup';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./popup.ts'] }),
    'popup.ts': [
      "type Side = 'top' | 'bottom';",
      "export type Order = 'asc' | 'desc';",
      'export function Popup() {}',
      'export namespace Popup {',
      '  export interface State { side: Side; tried: Side[]; next?: Side; order: Order }',
      '}',
    ].join('\n'),
  });

  const generator = createTypeGenerator({ root, types: {}, references: [{ of, name: 'Popup' }] });
  const { modules } = await generator.generate();

  expect(modules[of].parts.Popup.additionalTypes[0].code).toMatchInlineSnapshot(`
    "type PopupState = {
      side: 'top' | 'bottom';
      tried: ('top' | 'bottom')[];
      next?: 'top' | 'bottom';
      order: Order;
    };"
  `);
});

it('links module types when a page has the only reference to a module', async () => {
  const of = '@test/button';
  const url = '/button';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./button.ts'] }),
    'button.ts':
      'export function Button(options: ButtonOptions) {}\nexport interface ButtonOptions { id: string }',
  });

  const generator = createTypeGenerator({ root, types: {} });
  const single = await generator.generate([], [{ of, url }]);
  const link = { ButtonOptions: '/button#buttonoptions' };

  expect(single.links).toEqual({ Button: '/button', ...link });
  expect(single.modules[of].parts.default.links).toMatchObject(link);

  const split = await generator.generate([], [{ of, url, name: 'Button' }]);

  expect(split.links).toEqual({ Button: '/button' });
});
