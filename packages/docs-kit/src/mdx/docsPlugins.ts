import path from 'node:path';
import type { Program } from 'estree';
import type { Root as HastRoot } from 'hast';
import type { Root as MdastRoot } from 'mdast';
import type { MdxJsxFlowElement } from 'mdast-util-mdx';
import type { Plugin } from 'unified';
import { visit, SKIP } from 'unist-util-visit';
import { attributes, isMdxElement, readMetadata, readReference } from './readMetadata.js';
import type { MdxElement } from './readMetadata.js';
import { relativeImport } from '../modules/relativeImport.js';
import { CONFIG_FILE, loadConfig, normalizeConfig } from '../docsConfig.js';
import type { DocsConfig, NormalizedConfig } from '../docsConfig.js';
import { parseProgram } from '../modules/parseProgram.js';
import { findDemoIndex } from '../demo/findDemoIndex.js';
import { parseFence } from '../codeBlock/parseFence.js';
import { highlightCode } from '../codeBlock/highlightCode.js';
import { getTypesPath, referenceKey } from '../reference/snapshotKeys.js';

interface Options {
  root?: string;
  config?: DocsConfig;
}

function program(source: string): Program {
  return parseProgram('mdx.mjs', source) as Program;
}

function expression(node: MdxElement, name: string, value: string) {
  node.attributes.push({
    type: 'mdxJsxAttribute',
    name,
    value: {
      type: 'mdxJsxAttributeValueExpression',
      value,
      data: { estree: program(value) },
    },
  });
}

function addMetadata(tree: MdastRoot, config: NormalizedConfig, statements: string[]) {
  const { title, description, explicit } = readMetadata(tree);
  const fields: Record<string, string> = {};

  if (title) {
    fields.title = title + (config.titleSuffix ?? '');
  }

  if (description) {
    fields.description = description;
  }

  // @next/mdx runs webpack's client SWC pass, which rejects a direct metadata binding.
  const value = `export const { metadata } = { metadata: ${JSON.stringify(fields)} };`;

  if (!explicit) {
    statements.push(value);

    return;
  }

  const statement = program(value).body[0];

  const template =
    statement.type === 'ExportNamedDeclaration' &&
    statement.declaration?.type === 'VariableDeclaration' &&
    statement.declaration.declarations[0];

  const property =
    template && template.init?.type === 'ObjectExpression' && template.init.properties[0];

  if (!property || property.type !== 'Property' || property.value.type !== 'ObjectExpression') {
    throw new Error('Expected a metadata object.');
  }

  for (const node of tree.children.filter((child) => child.type === 'mdxjsEsm')) {
    for (const entry of node.data?.estree?.body ?? []) {
      if (
        entry.type !== 'ExportNamedDeclaration' ||
        entry.declaration?.type !== 'VariableDeclaration'
      ) {
        continue;
      }

      for (const item of entry.declaration.declarations) {
        if (item.id.type === 'Identifier' && item.id.name === 'metadata' && item.init) {
          property.value.properties.push({ type: 'SpreadElement', argument: item.init });
          item.id = template.id;
          item.init = template.init;

          return;
        }
      }
    }
  }
}

export const remarkDocs: Plugin<[Options?], MdastRoot> = function remarkDocs({
  root = process.cwd(),
  config: options,
} = {}) {
  return async (tree, file) => {
    const config = options ? normalizeConfig(options, root) : await loadConfig(root);
    const directory = path.dirname(file.path);
    const statements: string[] = [];
    const tasks: Promise<void>[] = [];
    const modules = new Map<string, { id: string; resolve: () => string | Promise<string> }>();
    let demos = 0;
    let blocks = 0;

    function addImport(request: string, resolve: () => string | Promise<string> = () => request) {
      const existing = modules.get(request);

      if (existing !== undefined) {
        return existing.id;
      }

      const id = `__docs${modules.size}`;
      modules.set(request, { id, resolve });

      return id;
    }

    addMetadata(tree, config, statements);
    visit(tree, (node) => {
      try {
        if (isMdxElement(node) && node.name === 'Demo') {
          const { src, id } = attributes(node);

          if (typeof src !== 'string' || !src.startsWith('.')) {
            throw new Error('Demo needs a relative src path');
          }

          const demo = path.resolve(directory, src);
          const query = demos < config.prehighlightDemoCount ? '?variants&eager' : '?variants';
          demos += 1;

          const variants = addImport(demo + query, async () => {
            const entry = await findDemoIndex(demo);

            return relativeImport(directory, entry) + query;
          });

          expression(node, 'variants', variants);

          node.attributes = node.attributes.filter(
            (attr) => attr.type !== 'mdxJsxAttribute' || attr.name !== 'src',
          );
          expression(
            node,
            'src',
            JSON.stringify(path.relative(config.repoRoot, demo).split(path.sep).join('/')),
          );

          if (!id) {
            expression(node, 'id', JSON.stringify(path.basename(demo)));
          }
        }

        if (isMdxElement(node) && node.name === 'Reference') {
          const { of = '', name, part } = readReference(node);
          getTypesPath(config.generatedDir, of);
          const key = referenceKey(name, part);

          const data = addImport(
            `${relativeImport(directory, config.configFile)}?types=${encodeURIComponent(of)}`,
          );

          expression(node, 'data', `${data} && ${data}.parts[${JSON.stringify(key)}]`);
        }

        if (node.type === 'code') {
          const props = parseFence(node);
          const eager = blocks < config.prehighlightCodeBlockCount;
          blocks += 1;

          const replacement: MdxJsxFlowElement = {
            type: 'mdxJsxFlowElement',
            name: 'CodeBlock',
            attributes: [],
            children: [],
            position: node.position,
          };

          Object.assign(node, replacement);

          for (const [key, value] of Object.entries(props)) {
            if (value !== undefined) {
              expression(replacement, key, JSON.stringify(value));
            }
          }

          if (eager) {
            tasks.push(
              highlightCode(props).then((html) =>
                expression(replacement, 'html', JSON.stringify(html)),
              ),
            );
          }
        }
      } catch (error) {
        file.fail(error instanceof Error ? error.message : String(error), node);
      }
    });

    const imports = Array.from(modules.values(), async ({ id, resolve }) => {
      const request = await resolve();

      return `import ${id} from ${JSON.stringify(request)};`;
    });

    const [resolved] = await Promise.all([Promise.all(imports), Promise.all(tasks)]);
    statements.push(...resolved);

    if (statements.length) {
      const value = statements.join('\n');
      tree.children.unshift({ type: 'mdxjsEsm', value, data: { estree: program(value) } });
    }
  };
};

export const rehypeTypeLinks: Plugin<[{ root?: string }?], HastRoot> = function rehypeTypeLinks({
  root = process.cwd(),
} = {}) {
  return (tree, file) => {
    let used = false;

    visit(tree, (node) => {
      if (node.type !== 'element') {
        return undefined;
      }

      if (node.tagName === 'a' || node.tagName === 'pre') {
        return SKIP;
      }

      if (
        node.tagName === 'code' &&
        node.children.length === 1 &&
        node.children[0].type === 'text'
      ) {
        used = true;
        node.children = [
          {
            type: 'mdxJsxTextElement',
            name: '__DocsTypeLink',
            attributes: [],
            children: node.children,
          },
        ];

        return SKIP;
      }

      return undefined;
    });

    if (used) {
      const request = relativeImport(path.dirname(file.path), path.join(root, CONFIG_FILE));
      const value = `import __DocsTypeLink from ${JSON.stringify(`${request}?links`)};`;
      tree.children.unshift({ type: 'mdxjsEsm', value, data: { estree: program(value) } });
    }
  };
};
