import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createTypeGenerator } from './createTypeGenerator.js';
import { getTypesPath } from './snapshotKeys.js';

it('keeps module names local and preserves linked documentation across edits', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const of = '@test/merge';
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '@test/*': ['./*'] }, types: [] } }),
  );
  await writeFile(
    join(root, 'ui.ts'),
    'export function Input() {}\nexport namespace Input { export interface Props { text: string } }',
  );
  await writeFile(
    join(root, 'merge.ts'),
    [
      'type InputProps = { value: string };',
      'export function merge(value: string) { return value; }',
      '/** Calls {@link merge} with {@link hidden}. */',
      'export function mergeAll(props: InputProps[]) { return props; }',
    ].join('\n'),
  );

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

  expect.soft(mergeAll).toEqual(initial.modules[of].parts.mergeAll);
  expect(mergeAll).toMatchObject({
    description: 'Calls [`merge`](#merge) with `hidden`.',
    signatures: [{ parameters: [{ type: 'InputProps[]' }] }],
  });
});

it('omits @ignore exports from snapshots and rejects explicit references to them', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const of = '@shop/price';
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { [of]: ['./price.ts'] }, types: [] } }),
  );
  await writeFile(
    join(root, 'price.ts'),
    [
      'export function formatPrice() {}',
      'export function parsePrice() {}',
      '/** @ignore */',
      'export function roundPrice() {}',
      '/** @ignore */',
      'export type InternalPrice = number;',
    ].join('\n'),
  );

  const generator = createTypeGenerator({ root, types: {} });
  const { modules } = await generator.generate([], [{ of, name: 'formatPrice' }]);
  expect(Object.keys(modules[of].extras)).toEqual(['parsePrice']);
  expect(modules[of].additionalTypes).toEqual([]);

  await expect(generator.generate([], [{ of, name: 'roundPrice' }])).rejects.toThrow(
    'no documented export for "roundPrice"',
  );
});

it('formats API rows and keeps module types separate from the default export', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const of = '@test/actions';
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { [of]: ['./actions.ts'] }, types: [] } }),
  );
  await writeFile(
    join(root, 'actions.ts'),
    [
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
  );
  const generator = createTypeGenerator({ root, types: {}, references: [{ of }] });
  const { modules } = await generator.generate();
  const snapshot = modules[of];

  expect.soft(snapshot.parts.default.additionalTypes).toEqual([]);
  expect.soft(snapshot.additionalTypes.map((type) => type.name)).toEqual(['Options', 'Subset']);
  expect(snapshot.additionalTypes[0].code).toContain('onChange: (value: string) => void;');
  expect(snapshot.additionalTypes[0].code).toContain(
    '   * @default asc\n   * @deprecated\n   */\n  order: Order;',
  );
  expect(snapshot.parts.default).toMatchObject({
    signatures: [
      {
        expandedProperties: {
          sort: {
            type: "'first' | 'last'",
            see: '- See [example.com](https://www.example.com/keys)\n- See Keys',
          },
          items: { type: '({ text: string })[] | Group[]' },
          tag: { type: 'keyof JSX.IntrinsicElements' },
          subset: { type: "Omit<Keys, 'last'>" },
          onChange: { type: 'Callback<string>' },
        },
        returnValue: { type: 'Result<{}>' },
      },
    ],
  });
});

it('updates through a transitive JSDoc edit and leaves unchanged snapshots untouched', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-types-'));
  const outputDir = join(root, 'generated');
  const changedFile = join(root, 'shared.ts');
  const references = [{ of: '@test/entry' }, { of: '@test/other' }];

  const writeShared = (description: string) =>
    writeFile(changedFile, `/** ${description} */\nexport function open() { return true; }\n`);

  try {
    await Promise.all([
      writeFile(
        join(root, 'entry.ts'),
        [
          "export { open } from './shared';",
          "export type Values<T extends string = 'a'> = T[];",
          'export type Result<T> = T extends true ? number : string;',
          "export type Action = { reason: 'open' } | { reason: 'close' };",
        ].join('\n'),
      ),
      writeFile(join(root, 'other.ts'), 'export function close() { return false; }'),
      writeFile(
        join(root, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            module: 'esnext',
            moduleResolution: 'bundler',
            paths: { '@test/*': ['./*'] },
            types: [],
          },
        }),
      ),
      writeShared('Open the dialog.'),
    ]);

    const generator = createTypeGenerator({ root, outputDir, references, types: {} });
    const entry = getTypesPath(outputDir, '@test/entry');
    const other = getTypesPath(outputDir, '@test/other');

    await generator.generate();
    const initial = await readFile(entry, 'utf8');
    expect(initial).toContain('Open the dialog.');
    expect(initial).toContain("type Values<T extends string = 'a'> = T[];");
    expect(initial).toContain('type Result<T> = T extends true ? number : string;');
    expect(initial).toContain("reason: 'open'");
    const original = await stat(other);

    await writeShared('Open the modal.');
    await generator.generate([changedFile]);
    const updated = await readFile(entry, 'utf8');
    expect(updated).toContain('Open the modal.');
    expect(updated).not.toContain('Open the dialog.');
    expect((await stat(other)).mtimeMs).toBe(original.mtimeMs);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps namespace names unless the site supplies an export formatter', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-types-'));
  const of = '@test/preview';
  const outputDir = join(root, 'generated');

  try {
    await Promise.all([
      writeFile(join(root, 'index.ts'), "export * as ImagePreview from './image';"),
      writeFile(join(root, 'image.ts'), 'export function open() { return true; }'),
      writeFile(
        join(root, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            module: 'esnext',
            moduleResolution: 'bundler',
            paths: { [of]: ['./index.ts'] },
            types: [],
          },
        }),
      ),
    ]);

    const input = { root, outputDir, references: [{ of, part: 'open' }] };
    const original = await createTypeGenerator({ ...input, types: {} }).generate();
    expect(original.modules[of].parts.open.name).toBe('ImagePreview.open');

    const renamed = await createTypeGenerator({
      ...input,
      references: [{ of, name: 'Image', part: 'open' }],
      types: { formatExportName: (name) => name.replace('ImagePreview.', 'Image.') },
    }).generate();

    expect(renamed.modules[of].parts['Image.open'].name).toBe('Image.open');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('preserves public names and expands aliases in reference details', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'docs-kit-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  await writeFile(
    join(root, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { paths: { '@test/ui': ['./ui.ts'] }, types: [] } }),
  );
  await writeFile(
    join(root, 'ui.ts'),
    [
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
  );

  const of = '@test/ui';
  const references = ['configure', 'select'].map((name) => ({ of, name }));
  const { modules } = await createTypeGenerator({ root, types: {}, references }).generate();
  const { configure, select } = modules[of].parts;

  expect(configure).toMatchObject({
    signatures: [
      {
        expandedTypeName: 'PublicOptions',
        expandedProperties: { z: { type: 'Align', detailedType: "'start' | 'end'" } },
        returnValue: { type: 'PublicOptions' },
      },
    ],
  });
  expect(select).toMatchObject({
    signatures: [
      { parameters: [{ type: 'List<T> | undefined' }], returnValue: { type: 'PublicValue' } },
    ],
  });
});
