import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createTypeGenerator } from './createTypeGenerator.js';
import { getTypesPath } from './snapshotKeys.js';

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
