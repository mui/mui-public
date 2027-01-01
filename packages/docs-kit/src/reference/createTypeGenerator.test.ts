import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createFixture } from '../../test/createFixture.js';
import { CONFIG_FILE } from '../docsConfig.js';
import apiReferenceLoader from '../loaders/apiReferenceLoader.js';
import { createTypeGenerator } from './createTypeGenerator.js';
import type { ReferenceConfig } from './referenceTypes.js';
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
              "examples": undefined,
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

async function createSharedSite() {
  const names = ['first', 'second', 'third'];
  const shared = (type: string) => `export type Options = { value: ${type} };`;

  const root = await createFixture({
    [CONFIG_FILE]: 'export default {};',
    'tsconfig.json': tsconfig({ '@test/*': ['./*'] }),
    'shared.ts': shared('string'),
    ...Object.fromEntries(
      names.map((name) => [
        `${name}.ts`,
        `import type { Options } from './shared';\nexport function ${name}(options: Options) {}`,
      ]),
    ),
  });

  const outputDir = join(root, '.docs-kit');
  const references = names.map((name) => ({ of: `@test/${name}` }));
  const extracted = new Map<string, string[]>();

  const updated = () =>
    names.filter((name) => {
      const file = getTypesPath(outputDir, `@test/${name}`);

      return existsSync(file) && readFileSync(file, 'utf8').includes('number');
    });

  // Runs whenever a module is extracted.
  const formatExportName = (name: string) => {
    extracted.set(name, extracted.get(name) ?? updated());

    return name;
  };

  const generator = createTypeGenerator({
    root,
    outputDir,
    references,
    types: { formatExportName },
  });

  await generator.generate();

  async function editShared() {
    extracted.clear();
    await writeFile(join(root, 'shared.ts'), shared('number'));
    await generator.generate([join(root, 'shared.ts')]);

    return Object.fromEntries(extracted);
  }

  async function compilePage(name: string) {
    const output = await apiReferenceLoader.call(
      {
        resourcePath: join(root, CONFIG_FILE),
        resourceQuery: `?types=${encodeURIComponent(`@test/${name}`)}`,
        getResolve: () => async () => false,
        cacheable() {},
        getOptions: () => ({ root }),
        addDependency() {},
        addMissingDependency() {},
      },
      '',
    );

    const { default: data } = await import(`data:text/javascript,${encodeURIComponent(output)}`);

    return () => data.parts;
  }

  return { root, generator, editShared, updated, compilePage };
}

it('writes one module affected by a shared edit before extracting the rest', async () => {
  const { editShared } = await createSharedSite();

  expect(await editShared()).toEqual({ first: [], second: ['first'], third: ['first'] });
});

it('starts with the module of the page rendered last', async () => {
  const { editShared, compilePage } = await createSharedSite();
  const renderThird = await compilePage('third');
  const renderSecond = await compilePage('second');

  renderThird();
  expect(Object.keys(await editShared())[0]).toBe('third');

  renderSecond();
  expect(Object.keys(await editShared())[0]).toBe('second');

  renderThird();
  expect(Object.keys(await editShared())[0]).toBe('third');
});

it('updates the remaining modules after an edit that fails', async () => {
  const { root, generator, editShared, updated } = await createSharedSite();
  const first = join(root, 'first.ts');
  const source = await readFile(first, 'utf8');

  await writeFile(first, "import './shared';");
  await generator.generate([first]).catch(() => {});
  await expect(editShared()).rejects.toThrow('no documented export');

  await writeFile(first, source);
  await generator.generate([first]);

  expect(updated()).toEqual(['first', 'second', 'third']);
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

it('keeps the export name in row IDs when the site formats the name', async () => {
  const of = '@test/preview';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./index.ts'] }),
    'index.ts': "export * as ImagePreview from './image';",
    'image.ts': [
      'export function open(url: string) {}',
      'export class Handle { constructor(id: string) {} size = 1; close(force: boolean) {} }',
    ].join('\n'),
  });

  const { modules } = await createTypeGenerator({
    root,
    references: ['open', 'Handle'].map((part) => ({ of, name: 'Image', part })),
    types: { formatExportName: (name) => name.replace('ImagePreview.', 'Image.') },
  }).generate();

  const ids = JSON.stringify(modules[of].parts).match(/(?<="id":")[^"]+/g);

  expect(ids).toEqual([
    'ImagePreviewopen-url',
    'ImagePreview.Handle-id',
    'ImagePreview.Handle-size',
    'ImagePreview.Handle-close',
    'ImagePreview.Handle-force',
  ]);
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
      'type Size = number | string;',
      "export type Order = 'asc' | 'desc';",
      'export function Popup() {}',
      'export namespace Popup {',
      '  export interface State { side: Side; tried: Side[]; next?: Side; size: Size; order: Order }',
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
      size: number | string;
      order: Order;
    };"
  `);
});

it('shows the public members of a class exported as a type', async () => {
  const of = '@test/items';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./items.ts'] }),
    'items.ts': [
      'export function createItems() {}',
      'declare class Items<in out Item, Value> {',
      '  protected constructor();',
      '  static create(): void;',
      '  readonly size: number;',
      '  /** Finds an item. */',
      '  get(value: Value): Item | undefined;',
      '  groupBy<Key extends string | number>(getKey: (item: Item) => Key): Groups<Key>;',
      '  at(index: number): Item;',
      '  at(key: string): Item[];',
      '  /** @internal */',
      '  reset(): void;',
      '}',
      'export interface Groups<Key> { keys: Key[] }',
      'declare class Opaque<Item> { private constructor(); private readonly brand: Item }',
      'export type { Items, Opaque };',
      'export type ItemsClass = typeof Items;',
    ].join('\n'),
  });

  const references = [{ of, name: 'createItems' }];
  const { modules } = await createTypeGenerator({ root, types: {}, references }).generate();
  const code = new Map(modules[of].additionalTypes.map((entry) => [entry.name, entry.code]));

  expect(code.get('Opaque')).toBeUndefined();
  expect(code.get('ItemsClass')).toBe('type ItemsClass = typeof Items;');

  expect(code.get('Items')).toMatchInlineSnapshot(`
    "type Items<Item, Value> = {
      readonly size: number;
      /** Finds an item. */
      get(value: Value): Item | undefined;
      groupBy<Key extends string | number>(getKey: (item: Item) => Key): Groups<Key>;
      at(index: number): Item;
      at(key: string): Item[];
    };"
  `);
});

it('quotes strings in tuples once and shows the public names of their types', async () => {
  const of = '@test/source';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./source.ts'] }),
    'source.ts': [
      'export function subscribe() {}',
      'interface Details { id: string }',
      'export type { Details as ChangeDetails };',
      "export type Args = [type: 'change', details: Details] | readonly ['close', (() => void)[]];",
    ].join('\n'),
  });

  const references = [{ of, name: 'subscribe' }];
  const { modules } = await createTypeGenerator({ root, types: {}, references }).generate();

  expect(modules[of].additionalTypes.find(({ name }) => name === 'Args')?.code).toBe(
    "type Args = ['change', ChangeDetails] | readonly ['close', (() => void)[]];",
  );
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

async function createCachedSite() {
  const root = await createFixture({
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        noLib: true,
        paths: { '@test/*': ['./*'] },
        types: [],
      },
    }),
    'dialog/index.ts': [
      "import type { Options } from '../shared';",
      '/** Opens. */',
      'export function open(options: Options) {}',
    ].join('\n'),
    'menu/index.ts': '/** Closes. */\nexport function close() {}',
    'shared/index.ts': 'export type Options = { modal: boolean };',
  });

  const outputDir = join(root, '.docs-kit');
  const cacheFile = join(outputDir, '.cache/types.json');

  const references = [
    { of: '@test/dialog', name: 'open' },
    { of: '@test/menu', name: 'close' },
  ];

  async function describeParts(types: ReferenceConfig = {}) {
    const { modules } = await createTypeGenerator({
      root,
      outputDir,
      references,
      types,
    }).generate();

    return Object.values(modules).flatMap(({ parts }) =>
      Object.values(parts).map(({ name, description }) => `${name}: ${description}`),
    );
  }

  expect(await describeParts()).toEqual(['open: Opens.', 'close: Closes.']);

  // Mark the saved copy to tell reused types from extracted ones.
  const cache = await readFile(cacheFile, 'utf8');
  await writeFile(cacheFile, cache.replace('Opens.', 'Saved.').replace('Closes.', 'Saved.'));

  return { root, describeParts };
}

it('extracts only modules whose sources changed since the last run', async () => {
  const { root, describeParts } = await createCachedSite();

  expect(await describeParts()).toEqual(['open: Saved.', 'close: Saved.']);

  await writeFile(join(root, 'menu/index.ts'), '/** Hides. */\nexport function close() {}');

  expect(await describeParts()).toEqual(['open: Saved.', 'close: Hides.']);

  await writeFile(join(root, 'shared.ts'), 'export type Options = { nested: boolean };');

  expect(await describeParts()).toEqual(['open: Opens.', 'close: Hides.']);
});

it('extracts every module again when the name formatter changes', async () => {
  const { describeParts } = await createCachedSite();

  expect(await describeParts({ formatExportName: (name) => name.toUpperCase() })).toEqual([
    'OPEN: Opens.',
    'CLOSE: Closes.',
  ]);
  expect(await describeParts({ formatExportName: (name) => name })).toEqual([
    'open: Opens.',
    'close: Closes.',
  ]);
});

it('orders unions the same way no matter which modules are extracted', async () => {
  const root = await createFixture({
    'tsconfig.json': JSON.stringify({
      compilerOptions: { noLib: true, paths: { '@test/*': ['./*'] }, types: [] },
    }),
    'shared.ts': [
      'export interface A { a: 1 }',
      'export interface B { b: 1 }',
      'export interface Values { a: A; b: B }',
    ].join('\n'),
    'first.ts': [
      "import type { A, B } from './shared';",
      'export function first(b: B, a: A) {}',
    ].join('\n'),
    'second.ts': [
      "import type { Values } from './shared';",
      'export function second(value: Values[keyof Values]) {}',
    ].join('\n'),
  });

  async function describeSecond(...modules: string[]) {
    const generator = createTypeGenerator({
      root,
      types: {},
      references: modules.map((of) => ({ of })),
    });

    return (await generator.generate()).modules['@test/second'];
  }

  expect(await describeSecond('@test/first', '@test/second')).toEqual(
    await describeSecond('@test/second'),
  );
});

const vendorTypes = [
  'export interface ReactElement {}',
  'export interface ToggleState { pressed: boolean }',
  'export type ElementProps<State> = { title?: string } & {',
  '  /** Class name, or a function of the state. */',
  '  className?: string | ((state: State) => string);',
  '};',
  'export interface Box<Value> { value: Value }',
].join('\n');

async function generateGrid(
  source: string,
  types: ReferenceConfig = {},
  files: Record<string, string> = {},
) {
  const of = '@test/grid';

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./grid/index.ts'] }),
    'node_modules/vendor/index.d.ts': vendorTypes,
    'grid/index.ts': "export * as Grid from './parts';",
    'grid/parts.ts': source,
    ...files,
  });

  const generator = createTypeGenerator({ root, types });

  const { modules } = await generator.generate(
    [],
    [
      { of, part: 'Root' },
      { of, part: '$additional' },
    ],
  );

  const { Root, $additional } = modules[of].parts;

  if (Root.kind !== 'function') {
    throw new Error('Expected Root to be a function.');
  }

  const [{ parameters, expandedProperties = {} }] = Root.signatures;

  return { Root, additionalTypes: $additional.additionalTypes, parameters, expandedProperties };
}

it('prints the source of an alias of an external type', async () => {
  const { Root } = await generateGrid(`
    import type { ToggleState } from 'vendor';
    export type RootState = ToggleState;
    export function Root() {}
    export namespace Root { export type State = RootState }
  `);

  expect(Root.additionalTypes.map(({ code }) => code)).toEqual([
    'type GridRootState = ToggleState;',
  ]);
});

it('lists the types of a namespace that belong to no part', async () => {
  const { additionalTypes } = await generateGrid(
    `
      export type { GridQuery as Query, GridSize as Size } from './types';
      export { GridRoot as Root } from './root';
    `,
    {},
    {
      'grid/index.ts': `
        export * as Grid from './parts';
        export type * from './root';
        export type Size = string;
      `,
      'grid/types.ts': `
        export interface GridQuery { page: number }
        export type GridSize = number;
      `,
      'grid/root.ts': `
        export function GridRoot() {}
        export namespace GridRoot { export interface State { open: boolean } }
      `,
    },
  );

  expect(additionalTypes.map(({ id, name, label }) => ({ id, name, label }))).toEqual([
    { id: 'query', name: 'Grid.Query', label: 'Query' },
    { id: 'grid.size', name: 'Grid.Size', label: 'Grid.Size' },
    { id: 'size', name: 'Size', label: 'Size' },
  ]);
});

it('keeps every example of a prop in source order', async () => {
  const { expandedProperties } = await generateGrid(`
    export function Root(props: {
      /**
       * Rows to render.
       * @example 1
       * @example 2
       */
      rows: number;
    }) {}
  `);

  expect(expandedProperties.rows.examples).toEqual(['1', '2']);
});

it('keeps the names of utility types and expands private aliases', async () => {
  const source = `
    interface Source<Row> { rows: Row[] }
    type Data<Row> = Source<Row> | readonly Row[];
    export type Sizes = Readonly<Record<string, number>>;
    export function Root<D extends Data<string>>(props: {
      sizes?: Sizes;
      limits: Readonly<{ max: number }>;
      data?: D;
    }) {}
  `;

  const { expandedProperties } = await generateGrid(
    source,
    {},
    {
      'grid/index.ts':
        "export * as Grid from './parts';\nexport type { Sizes as GridSizes } from './parts';",
    },
  );

  expect(
    Object.fromEntries(Object.values(expandedProperties).map(({ name, type }) => [name, type])),
  ).toEqual({
    sizes: 'Readonly<Record<string, number>>',
    limits: 'Readonly<{ max: number }>',
    data: 'Source<string> | readonly string[]',
  });
});

it('includes the configured props inherited from a package', async () => {
  const source = `
    import type { ElementProps } from 'vendor';
    export interface GridRootState { open: boolean }
    export interface RootProps extends ElementProps<GridRootState> { rows: number }
    export function Root(props: RootProps) {}
    export namespace Root { export type State = GridRootState }
  `;

  const { expandedProperties } = await generateGrid(source, {
    inheritedExternalProps: { ElementProps: { from: 'vendor', props: ['className'] } },
  });

  expect(Object.keys(expandedProperties)).toEqual(['rows', 'className']);
  expect(expandedProperties.className).toMatchObject({
    type: 'string | ((state: Grid.Root.State) => string)',
    description: 'Class name, or a function of the state.',
  });
});

it('documents a part whose state comes from a package', async () => {
  const of = '@test/grid';

  const part = (name: string) => `
    import type { ElementProps, ReactElement, ToggleState } from 'vendor';
    export type Grid${name}State = ToggleState;
    export interface Grid${name}Props extends ElementProps<Grid${name}State> {}
    export function Grid${name}(props: Grid${name}Props): ReactElement { throw props; }
    export namespace Grid${name} {
      /** Same as \`Toggle.State\`. */
      export type State = Grid${name}State;
    }
  `;

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./grid/index.ts'] }),
    'node_modules/vendor/index.d.ts': vendorTypes,
    'grid/index.ts': `
      export * as Grid from './parts';
      export type * from './checkbox';
      export type * from './switch';
    `,
    'grid/parts.ts': `
      export { GridCheckbox as Checkbox } from './checkbox';
      export { GridSwitch as Switch } from './switch';
    `,
    'grid/checkbox.ts': part('Checkbox'),
    'grid/switch.ts': part('Switch'),
  });

  const generator = createTypeGenerator({
    root,
    types: {
      inheritedExternalProps: { ElementProps: { from: 'vendor', props: ['className'] } },
      propParameterTypes: { className: { state: 'State' } },
    },
  });

  const { modules } = await generator.generate(
    [],
    ['Checkbox', 'Switch'].map((name) => ({ of, part: name })),
  );

  for (const name of ['Checkbox', 'Switch']) {
    const { [name]: entry } = modules[of].parts;
    const state = entry.additionalTypes.find((type) => type.name === `Grid.${name}.State`);

    expect(state?.description).toBe('Same as `Toggle.State`.');
    expect(entry.kind === 'component' && entry.props.className.type).toBe(
      `string | ((state: Grid.${name}.State) => string)`,
    );
  }
});

it('links to a namespaced type by its ID', async () => {
  const { Root, additionalTypes } = await generateGrid(`
    export interface Query { page: number }
    /** Runs a {@link Grid.Query}. */
    export function Root() {}
  `);

  expect(Root.description).toBe(`Runs a [\`Grid.Query\`](#${additionalTypes[0].id}).`);
});

it('links to the full ID of a type name that two namespaces share', async () => {
  const query = 'export interface Query { page: number }';

  const { Root, additionalTypes } = await generateGrid(
    `${query}\n/** Runs a {@link Grid.Query}. */\nexport function Root() {}`,
    {},
    {
      'grid/index.ts': "export * as Grid from './parts';\nexport * as Table from './table';",
      'grid/table.ts': query,
    },
  );

  expect(additionalTypes.map(({ id }) => id)).toEqual(['grid.query', 'table.query']);
  expect(Root.description).toBe('Runs a [`Grid.Query`](#grid.query).');
});

it('prints an alias of a generic external type as written', async () => {
  const { additionalTypes } = await generateGrid(`
    import type { Box, ElementProps, ToggleState } from 'vendor';
    export type Boxed = Box<string>;
    export type Element = ElementProps<ToggleState>;
    export function Root() {}
  `);

  expect(additionalTypes.map(({ code }) => code)).toEqual([
    'type GridBoxed = Box<string>;',
    'type GridElement = ElementProps<ToggleState>;',
  ]);
});

it('updates after an edit in a linked workspace package', async () => {
  const of = '@test/ui';
  const writeSize = (type: string) => `export type Size = ${type};`;
  const manifest = (name: string) => JSON.stringify({ name, types: './index.ts' });

  const repo = await realpath(
    await createFixture({
      'docs/tsconfig.json': tsconfig({}),
      'docs/env.ts': 'export {};',
      'core/package.json': manifest('@test/core'),
      'core/index.ts': writeSize("'small'"),
      'ui/package.json': manifest(of),
      'ui/index.ts': "import type { Size } from '@test/core';\nexport function getSize(): Size {}",
    }),
  );

  for (const [folder, name] of [
    ['docs', 'ui'],
    ['ui', 'core'],
  ]) {
    const scope = join(repo, folder, 'node_modules/@test');
    // eslint-disable-next-line no-await-in-loop -- Two folders, created in order.
    await mkdir(scope, { recursive: true });
    // eslint-disable-next-line no-await-in-loop
    await symlink(join(repo, name), join(scope, name));
  }

  const generator = createTypeGenerator({ root: join(repo, 'docs'), types: {} });
  await generator.generate([], [{ of }]);

  const core = join(repo, 'core/index.ts');
  await writeFile(core, writeSize("'large'"));
  const { modules } = await generator.generate([core], [{ of }]);

  expect(modules[of].parts.default).toMatchObject({
    signatures: [{ returnValue: { type: "'large'" } }],
  });
});

it('reads and follows the declaration files of the project', async () => {
  const of = '@test/theme';

  const declare = (modes: string) =>
    `declare module '@test/tokens' { export interface Theme { mode: ${modes} } }`;

  const root = await createFixture({
    'tsconfig.json': tsconfig({ [of]: ['./theme.ts'] }),
    'tokens.d.ts': declare("'light'"),
    'theme.ts':
      "import type { Theme } from '@test/tokens';\nexport function getMode(): Theme['mode'] {}",
  });

  const generator = createTypeGenerator({ root, types: {} });

  const getMode = async (changed: string[]) => {
    const { modules } = await generator.generate(changed, [{ of }]);
    const { default: part } = modules[of].parts;

    return part.kind === 'function' && part.signatures[0].returnValue.type;
  };

  expect(await getMode([])).toBe("'light'");

  const file = join(root, 'tokens.d.ts');
  await writeFile(file, declare("'dark'"));

  expect(await getMode([file])).toBe("'dark'");
});
