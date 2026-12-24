import type { Program } from 'estree';
import type { Root as MdastRoot } from 'mdast';
import type { MdxJsxFlowElement } from 'mdast-util-mdx';
import type { Plugin } from 'unified';
import { visit } from 'unist-util-visit';
import { readMetadata } from './readMetadata.js';
import type { MdxElement } from './readMetadata.js';
import { loadConfig, normalizeConfig } from '../docsConfig.js';
import type { DocsConfig, NormalizedConfig } from '../docsConfig.js';
import { parseProgram } from '../modules/parseProgram.js';
import { getCodeBlockProps } from '../codeBlock/getCodeBlockProps.js';
import { highlightCode } from '../codeBlock/highlightCode.js';

interface Options {
  root?: string;
  config?: DocsConfig;
}

function program(source: string): Program {
  return parseProgram('mdx.mjs', source, { preserveParens: false }) as Program;
}

function expression(node: MdxElement, name: string, value: string) {
  node.attributes.push({
    type: 'mdxJsxAttribute',
    name,
    value: {
      type: 'mdxJsxAttributeValueExpression',
      value,
      data: { estree: program(`(${value})`) },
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
    const statements: string[] = [];
    const tasks: Promise<void>[] = [];
    let blocks = 0;

    addMetadata(tree, config, statements);
    visit(tree, (node) => {
      try {
        if (node.type === 'code') {
          const props = getCodeBlockProps(node);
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

    await Promise.all(tasks);

    if (statements.length) {
      const value = statements.join('\n');
      tree.children.unshift({ type: 'mdxjsEsm', value, data: { estree: program(value) } });
    }
  };
};
