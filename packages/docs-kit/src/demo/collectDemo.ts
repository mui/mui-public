import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { ResolverFactory } from 'rolldown/experimental';
import { Visitor } from 'rolldown/utils';
import type { ESTree } from 'rolldown/utils';
import { parseMarkers } from '../codeBlock/parseMarkers.js';
import type { NormalizedConfig, VariantConfig } from '../docsConfig.js';
import { parseProgram } from '../utils/parseProgram.js';
import { stripLintComments } from '../utils/stripLintComments.js';
import type { DemoFile } from './useDemo.js';

interface DemoOptions {
  getMetadata?: VariantConfig['getMetadata'];
  source?: string;
  onRead?: (file: string) => void;
  resolve?: (file: string, request: string) => Promise<string | false>;
}

export async function createResolver(root: string) {
  const canonicalRoot = await realpath(root);

  const resolver = new ResolverFactory({
    tsconfig: 'auto',
    extensions: ['.tsx', '.ts', '.jsx', '.js', '.json'],
    symlinks: false,
  });

  return async (file: string, request: string) => {
    const result = await resolver.resolveFileAsync(file, request);

    if (result.path && root !== canonicalRoot && isSiteFile(result.path, canonicalRoot)) {
      return path.join(root, path.relative(canonicalRoot, result.path));
    }

    return result.path ?? false;
  };
}

function isSiteFile(file: string, root: string) {
  const relative = path.relative(root, file);

  return (
    !relative.startsWith('..') &&
    !path.isAbsolute(relative) &&
    !relative.split(path.sep).includes('node_modules')
  );
}

function readModule(file: string, source: string, programs?: ESTree.Program[]) {
  const program = parseProgram(file, source);
  const imports: ESTree.StringLiteral[] = [];
  programs?.push(program);
  new Visitor({
    ImportDeclaration(node) {
      imports.push(node.source);
    },
    ExportNamedDeclaration(node) {
      if (node.source) {
        imports.push(node.source);
      }
    },
    ExportAllDeclaration(node) {
      imports.push(node.source);
    },
    ImportExpression(node) {
      if (node.source.type === 'Literal' && typeof node.source.value === 'string') {
        imports.push(node.source);
      }
    },
  }).visit(program);

  return imports;
}

async function readText(file: string) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file));
  } catch (error) {
    if (error instanceof TypeError) {
      return undefined;
    }

    throw error;
  }
}

function moduleName(name: string) {
  return name.replace(/\.[jt]sx?$/, '');
}

function nameDemoFiles(files: DemoFile[]) {
  const names = new Set(files.map((file) => file.name));
  const modules = new Set(files.map((file) => moduleName(file.name)));

  for (const file of files) {
    if (!file.name.startsWith('../')) {
      continue;
    }

    const parts = file.path.split('/');
    let name = parts.pop()!;

    // Imports leave out the extension.
    while (modules.has(moduleName(name))) {
      const folder = parts.pop();

      if (!folder || folder === '..') {
        throw new Error(`Cannot distinguish shared demo file ${file.path}`);
      }

      name = `${folder}/${name}`;
    }

    file.name = name;
    names.add(name);
    modules.add(moduleName(name));
  }

  for (const file of files) {
    const basename = path.posix.basename(file.name);

    if (!basename.startsWith('_index.')) {
      continue;
    }

    const name = path.posix.join(path.posix.dirname(file.name), basename.slice(1));

    if (!names.has(name)) {
      file.name = name;
    }
  }
}

export async function collectDemo(
  entry: string,
  { root, repoRoot }: Pick<NormalizedConfig, 'root' | 'repoRoot'>,
  options: DemoOptions | ((file: string) => void) = {},
) {
  const {
    source: entrySource,
    getMetadata,
    onRead,
    resolve: resolveImport,
  } = typeof options === 'function' ? { onRead: options } : options;

  const resolve = resolveImport ?? (await createResolver(root));
  const files = new Map<string, DemoFile>();
  const edits: { importer: DemoFile; target: DemoFile; specifier: ESTree.StringLiteral }[] = [];
  const dependencies = new Set<string>();
  const programs: ESTree.Program[] | undefined = getMetadata ? [] : undefined;

  async function collect(file: string, input?: string): Promise<DemoFile | undefined> {
    const existing = files.get(file);

    if (existing) {
      return existing;
    }

    if (input === undefined) {
      onRead?.(file);
    }

    const source = input ?? (await readText(file));

    if (source === undefined) {
      return undefined;
    }

    const name = path.relative(path.dirname(entry), file).split(path.sep).join('/');
    const language = path.extname(file).slice(1);

    const item = {
      name,
      path: path.relative(repoRoot, file).split(path.sep).join('/'),
      source,
      language,
    };

    files.set(file, item);

    if (!/^(?:[jt]sx?|m[jt]s)$/.test(language)) {
      return item;
    }

    const imports = readModule(file, source, programs);

    // In the Pages Router, Turbopack's resolver rejects packages such as react.
    const targets = await Promise.all(
      imports.map(({ value }) => resolve(file, value).catch(() => false as const)),
    );

    for (const [index, specifier] of imports.entries()) {
      const { value } = specifier;
      const resolved = targets[index];

      if (!value.startsWith('.') && (!resolved || !isSiteFile(resolved, root))) {
        dependencies.add(
          value
            .split('/')
            .slice(0, value.startsWith('@') ? 2 : 1)
            .join('/'),
        );
        continue;
      }

      if (!resolved) {
        throw new Error(`Cannot resolve ${value} from ${file}`);
      }

      // eslint-disable-next-line no-await-in-loop -- Preserve depth-first file order and break cycles.
      const target = await collect(resolved);

      if (target) {
        edits.push({ importer: item, target, specifier });
      }
    }

    return item;
  }

  await collect(entry, entrySource);
  const output = [...files.values()];
  nameDemoFiles(output);

  for (const { importer, target, specifier } of edits.reverse()) {
    const { start, end, value } = specifier;
    const relative = path.posix.relative(path.posix.dirname(importer.name), target.name);

    if (
      value.startsWith('.') &&
      relative === path.posix.relative(path.posix.dirname(importer.path), target.path)
    ) {
      continue;
    }

    const request = relative.startsWith('../') ? relative : `./${relative}`;
    const replacement = path.extname(value) ? request : moduleName(request);
    importer.source =
      importer.source.slice(0, start + 1) + replacement + importer.source.slice(end - 1);
  }

  for (const file of output) {
    try {
      Object.assign(file, parseMarkers(stripLintComments(file.source)));
    } catch (error) {
      throw new Error(`${file.path}: ${error instanceof Error ? error.message : error}`, {
        cause: error,
      });
    }
  }

  return {
    files: output,
    dependencies: [...dependencies],
    metadata: programs && getMetadata?.(programs, Visitor),
  };
}
