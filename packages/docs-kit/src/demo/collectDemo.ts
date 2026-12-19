import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseSync, Visitor } from 'rolldown/utils';
import type { ESTree } from 'rolldown/utils';
import type { NormalizedConfig } from '../core/config.js';
import type { DemoFile } from './useDemo.js';

const extensions = ['', '.tsx', '.ts', '.jsx', '.js', '.json', '/index.tsx', '/index.ts'];

export function variantsFor(directory: string, config: Pick<NormalizedConfig, 'variants'>) {
  const folders = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name);

  for (const folder of folders) {
    if (!Object.hasOwn(config.variants, folder)) {
      throw new Error(`Unknown demo variant: ${folder}`);
    }
  }

  const variants = Object.entries(config.variants)
    .filter(([folder]) => folders.includes(folder))
    .map(([folder, options]) => {
      const entry = path.join(directory, folder, 'index.tsx');

      if (!statSync(entry, { throwIfNoEntry: false })?.isFile()) {
        throw new Error(`Missing demo variant entry: ${entry}`);
      }

      return { ...options, folder, entry };
    });

  if (!variants.length) {
    throw new Error(`No variants in ${directory}`);
  }

  return variants;
}

function resolveFile(file: string, request: string) {
  const base = path.resolve(path.dirname(file), request);

  const found = extensions
    .map((ext) => base + ext)
    .find((candidate) => statSync(candidate, { throwIfNoEntry: false })?.isFile());

  if (!found) {
    throw new Error(`Cannot resolve ${request} from ${file}`);
  }

  return found;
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

function fileName(file: string, root: string) {
  const relative = path.relative(root, file);

  if (!relative.startsWith('..')) {
    return relative.split(path.sep).join('/');
  }

  const name = path.basename(file);

  if (name === '_index.module.css') {
    return statSync(path.join(root, 'index.module.css'), { throwIfNoEntry: false })
      ? name
      : 'index.module.css';
  }

  if (name === 'index.module.css') {
    return `${path.basename(path.dirname(file))}.module.css`;
  }

  return name;
}

export function collectDemo(
  entry: string,
  repoRoot: string,
  onRead: (file: string) => void = () => {},
) {
  const files = new Map<string, DemoFile>();
  const dependencies = new Set<string>();
  const classNames = new Set<string>();

  function collect(file: string): string {
    const name = fileName(file, path.dirname(entry));

    if (files.has(file)) {
      return name;
    }

    onRead(file);
    const source = readFileSync(file, 'utf8');
    const language = path.extname(file).slice(1);

    const item = {
      name,
      path: path.relative(repoRoot, file).split(path.sep).join('/'),
      source,
      language,
    };

    files.set(file, item);

    if (!/^[jt]sx?$/.test(language)) {
      return name;
    }

    const { imports, classes } = readModule(file, source);

    for (const value of classes) {
      classNames.add(value);
    }

    const edits = [];

    for (const { value, start, end } of imports) {
      if (!value.startsWith('.')) {
        dependencies.add(
          value
            .split('/')
            .slice(0, value.startsWith('@') ? 2 : 1)
            .join('/'),
        );
        continue;
      }

      const target = collect(resolveFile(file, value));
      const relative = path.posix.relative(path.posix.dirname(name), target);
      const request = relative.startsWith('.') ? relative : `./${relative}`;
      edits.push({
        start: start + 1,
        end: end - 1,
        request: path.extname(value) ? request : request.replace(/\.[jt]sx?$/, ''),
      });
    }

    for (const { start, end, request } of edits.reverse()) {
      item.source = item.source.slice(0, start) + request + item.source.slice(end);
    }

    return name;
  }

  collect(entry);
  const names = new Set<string>();

  for (const { name } of files.values()) {
    if (names.has(name)) {
      throw new Error(`Duplicate demo filename ${name} in ${entry}`);
    }

    names.add(name);
  }

  return {
    files: [...files.values()],
    dependencies: [...dependencies],
    classNames: [...classNames],
  };
}
