import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DocsConfig } from '../docsConfig.js';
import { parseProgram } from '../modules/parseProgram.js';
import { createResolver } from './collectDemo.js';
import { resolveDemoEntry } from './resolveDemoEntry.js';

function readVariants(file: string, source: string) {
  const program = parseProgram(file, source);
  const imports = new Map<string, string>();

  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.importKind === 'type') {
      continue;
    }

    for (const specifier of statement.specifiers) {
      if (specifier.type === 'ImportDefaultSpecifier') {
        imports.set(specifier.local.name, statement.source.value);
      }
    }
  }

  const declaration = program.body.find(
    (node) => node.type === 'ExportDefaultDeclaration',
  )?.declaration;

  if (declaration?.type !== 'ObjectExpression' || !declaration.properties.length) {
    throw new Error(
      `${file}: Expected a non-empty default export such as export default { Example };`,
    );
  }

  const variants = new Map<string, string>();

  for (const property of declaration.properties) {
    if (property.type !== 'Property' || property.computed || property.key.type !== 'Identifier') {
      throw new Error(`${file}: Expected a static variant name`);
    }

    const name = property.key.name;
    const request = property.value.type === 'Identifier' && imports.get(property.value.name);

    if (!request) {
      throw new Error(`${file}: Expected a default import for "${name}"`);
    }

    if (variants.has(name)) {
      throw new Error(`${file}: Duplicate demo variant "${name}"`);
    }

    variants.set(name, request);
  }

  return variants;
}

type ResolveImport = (file: string, request: string) => Promise<string | false>;

export async function variantsFor(
  src: string,
  config: Pick<DocsConfig, 'variants' | 'root'>,
  resolveImport?: ResolveImport,
) {
  const entry = config.root && !path.isAbsolute(src) ? path.join(config.root, src) : src;
  const file = await resolveDemoEntry(entry);
  const resolve = resolveImport ?? (await createResolver(config.root ?? path.dirname(file)));

  return resolveVariants(file, await readFile(file, 'utf8'), config, resolve);
}

export async function resolveVariants(
  file: string,
  source: string,
  config: Pick<DocsConfig, 'variants'>,
  resolve: ResolveImport,
) {
  const variants = readVariants(file, source);

  return Promise.all(
    Array.from(variants, async ([name, request]) => {
      const entry = await resolve(file, request);

      if (!entry) {
        throw new Error(`${file}: Cannot resolve "${request}" for variant "${name}"`);
      }

      return { name, label: config.variants?.[name]?.label ?? name, entry };
    }),
  );
}
