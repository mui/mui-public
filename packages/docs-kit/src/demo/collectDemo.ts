import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { ResolverFactory } from 'rolldown/experimental';
import { parseSync, Visitor } from 'rolldown/utils';
import type { ESTree } from 'rolldown/utils';
import type { NormalizedConfig } from '../core/config.js';
import type { DemoFile } from './useDemo.js';

async function isFile(file: string) {
  try {
    return (await stat(file)).isFile();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false;
    }

    throw error;
  }
}

export async function variantsFor(directory: string, config: Pick<NormalizedConfig, 'variants'>) {
  const folders = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name);

  for (const folder of folders) {
    if (!Object.hasOwn(config.variants, folder)) {
      throw new Error(`Unknown demo variant: ${folder}`);
    }
  }

  const variants = Object.entries(config.variants)
    .filter(([folder]) => folders.includes(folder))
    .map(async ([folder, options]) => {
      const entry = path.join(directory, folder, 'index.tsx');

      if (!(await isFile(entry))) {
        throw new Error(`Missing demo variant entry: ${entry}`);
      }

      return { ...options, folder, entry };
    });

  if (!variants.length) {
    throw new Error(`No variants in ${directory}`);
  }

  return Promise.all(variants);
}

interface DemoOptions extends Pick<NormalizedConfig, 'sharedDemoFileName'> {
  root?: string;
  source?: string;
  onRead?: (file: string) => void;
  resolve?: (file: string, request: string) => Promise<string | false>;
}

async function createResolver(root: string) {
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

function readModule(file: string, source: string) {
  const { program, errors } = parseSync(file, source);

  if (errors.length) {
    throw new Error(`${file}: ${errors[0].message}`);
  }

  const imports: ESTree.StringLiteral[] = [];
  const declarations = new Map<string, ESTree.VariableDeclarator['init']>();
  const values: ESTree.Node[] = [];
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
    VariableDeclarator({ id, init }) {
      if (id.type === 'Identifier') {
        declarations.set(id.name, init);
      }
    },
    JSXAttribute({ name, value }) {
      if (name.type === 'JSXIdentifier' && name.name === 'className' && value) {
        values.push(value.type === 'JSXExpressionContainer' ? value.expression : value);
      }
    },
  }).visit(program);

  function text(node?: ESTree.Node | null, seen = new Set<string>()): string {
    if (node?.type === 'Literal' && typeof node.value === 'string') {
      return node.value;
    }

    if (node?.type === 'Identifier' && !seen.has(node.name)) {
      return text(declarations.get(node.name), new Set([...seen, node.name]));
    }

    if (node?.type === 'TemplateLiteral') {
      return node.quasis
        .map((part, i) => String(part.value.cooked) + text(node.expressions[i], seen))
        .join('');
    }

    if (node?.type === 'BinaryExpression' && node.operator === '+') {
      return text(node.left, seen) + text(node.right, seen);
    }

    return '';
  }

  return { imports, classes: values.flatMap((value) => text(value).split(/\s+/)).filter(Boolean) };
}

function nameSharedFiles(files: DemoFile[], rename: DemoOptions['sharedDemoFileName']) {
  const local = new Set<string>();
  const shared: DemoFile[] = [];

  for (const file of files) {
    if (file.name.startsWith('../')) {
      shared.push(file);
    } else {
      local.add(file.name);
    }
  }

  const used = new Set(local);

  for (const file of shared) {
    const name = rename?.(file.path, local) ?? path.posix.basename(file.path);

    if (!name || name === '.' || name === '..' || path.win32.basename(name) !== name) {
      throw new Error(`Invalid shared demo filename "${name}" for ${file.path}`);
    }

    file.name = name;

    if (used.has(name)) {
      const parent = path.posix.basename(path.posix.dirname(file.path));
      const prefix = parent === '.' || parent === '..' ? 'shared' : parent;
      file.name = `${prefix}-${name}`;

      for (let i = 2; used.has(file.name); i += 1) {
        file.name = `${prefix}-${i}-${name}`;
      }
    }

    used.add(file.name);
  }
}

export async function collectDemo(
  entry: string,
  repoRoot: string,
  options: DemoOptions | ((file: string) => void) = {},
) {
  const {
    root = path.dirname(entry),
    source: entrySource,
    sharedDemoFileName,
    onRead,
    resolve: resolveImport,
  } = typeof options === 'function' ? { onRead: options } : options;

  const resolve = resolveImport ?? (await createResolver(root));
  const files = new Map<string, DemoFile>();
  const edits: { importer: DemoFile; target: DemoFile; specifier: ESTree.StringLiteral }[] = [];
  const dependencies = new Set<string>();
  const classNames = new Set<string>();

  async function collect(file: string, input?: string): Promise<DemoFile> {
    const existing = files.get(file);

    if (existing) {
      return existing;
    }

    if (input === undefined) {
      onRead?.(file);
    }

    const source = input ?? (await readFile(file, 'utf8'));
    const name = path.relative(path.dirname(entry), file).split(path.sep).join('/');
    const language = path.extname(file).slice(1);

    const item = {
      name,
      path: path.relative(repoRoot, file).split(path.sep).join('/'),
      source,
      language,
    };

    files.set(file, item);

    if (!/^[jt]sx?$/.test(language)) {
      return item;
    }

    const { imports, classes } = readModule(file, source);

    for (const value of classes) {
      classNames.add(value);
    }

    const targets = await Promise.all(imports.map(({ value }) => resolve(file, value)));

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
      edits.push({ importer: item, target, specifier });
    }

    return item;
  }

  await collect(entry, entrySource);
  const output = [...files.values()];
  nameSharedFiles(output, sharedDemoFileName);

  for (const { importer, target, specifier } of edits.reverse()) {
    const { start, end, value } = specifier;
    const relative = path.posix.relative(path.posix.dirname(importer.name), target.name);
    const request = relative.startsWith('../') ? relative : `./${relative}`;
    const replacement = path.extname(value) ? request : request.replace(/\.[jt]sx?$/, '');
    importer.source =
      importer.source.slice(0, start + 1) + replacement + importer.source.slice(end - 1);
  }

  return {
    files: output,
    dependencies: [...dependencies],
    classNames: [...classNames],
  };
}
