import path from 'node:path';
import { readFileSync } from 'node:fs';
import { parse } from 'acorn';
import type { Program } from 'estree';
import type { Root as HastRoot } from 'hast';
import type { Root as MdastRoot } from 'mdast';
import type { MdxJsxFlowElement } from 'mdast-util-mdx';
import type { Plugin } from 'unified';
import { visit, SKIP } from 'unist-util-visit';
import { attributes, isMdxElement, readMetadata, readReference } from './metadata.js';
import type { MdxElement } from './metadata.js';
import type { NormalizedConfig } from '../core/config.js';
import { isPending } from '../core/waitForInput.js';
import type { DocsLoader } from '../loaders/createLoader.js';
import { DEMO_INDEX, variantsFor } from '../demo/variantsFor.js';
import { parseFence } from '../code/directives.js';
import { highlight } from '../code/highlight.js';
import { getTypesPath, referenceKey } from '../reference/paths.js';

interface Options {
  config: NormalizedConfig;
  loader: DocsLoader;
}

function program(source: string): Program {
  // Acorn emits ESTree nodes but declares them with a separate type hierarchy.
  return parse(source, { ecmaVersion: 'latest', sourceType: 'module' }) as Program;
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

  if (!explicit) {
    statements.push(`export const metadata = ${JSON.stringify(fields)};`);

    return;
  }

  const expression = program(`(${JSON.stringify(fields)})`).body[0];

  if (
    expression.type !== 'ExpressionStatement' ||
    expression.expression.type !== 'ObjectExpression'
  ) {
    throw new Error('Expected the generated metadata to be an object expression.');
  }

  for (const node of tree.children.filter((child) => child.type === 'mdxjsEsm')) {
    for (const statement of node.data?.estree?.body ?? []) {
      if (
        statement.type !== 'ExportNamedDeclaration' ||
        statement.declaration?.type !== 'VariableDeclaration'
      ) {
        continue;
      }

      for (const item of statement.declaration.declarations) {
        if (item.id.type === 'Identifier' && item.id.name === 'metadata' && item.init) {
          item.init = {
            ...expression.expression,
            properties: [
              ...expression.expression.properties,
              { type: 'SpreadElement', argument: item.init },
            ],
          };
        }
      }
    }
  }
}

function relative(directory: string, file: string) {
  const name = path.relative(directory, file).split(path.sep).join('/');

  return name.startsWith('.') ? name : `./${name}`;
}

export const remarkDocs: Plugin<[Options], MdastRoot> = function remarkDocs({ config, loader }) {
  return async (tree, file) => {
    const directory = path.dirname(file.path);
    const statements: string[] = [];
    const tasks: Promise<void>[] = [];
    const modules = new Map<string, string>();
    const demos: { node: MdxElement; directory: string }[] = [];
    let blocks = 0;

    function addImport(request: string) {
      const existing = modules.get(request);

      if (existing !== undefined) {
        return existing;
      }

      const id = `__docs${modules.size}`;
      statements.push(`import ${id} from ${JSON.stringify(request)};`);
      modules.set(request, id);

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
          loader.addDependency(path.join(demo, DEMO_INDEX));

          demos.push({ node, directory: demo });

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
            `${relative(directory, config.configFile)}?types=${encodeURIComponent(of)}`,
          );

          expression(node, 'data', `${data} && ${data}.parts[${JSON.stringify(key)}]`);
        }

        if (node.type === 'code') {
          const props = parseFence(node);
          const eager = blocks < config.eagerCodeBlocks;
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
              highlight(props).then((html) =>
                expression(replacement, 'html', JSON.stringify(html)),
              ),
            );
          }
        }
      } catch (error) {
        file.fail(error instanceof Error ? error.message : String(error), node);
      }
    });

    const [entries] = await Promise.all([
      Promise.all(
        demos.map(async ({ node, directory: demo }) => {
          try {
            const resolve = loader.getResolve({});

            return await variantsFor(demo, config, (file, request) =>
              resolve(path.dirname(file), request),
            );
          } catch (error) {
            return file.fail(error instanceof Error ? error.message : String(error), node);
          }
        }),
      ),
      Promise.all(tasks),
    ]);

    if (entries.length) {
      statements.push('import {createElement as __live} from "react";');
    }

    entries.forEach((items, demoIndex) => {
      const eager = demoIndex < config.eagerDemos;

      const variants = items.map(({ name, label, entry }, index) => {
        const request = relative(directory, entry);
        const component = addImport(request);

        const code = addImport(
          `${request}?demo=${encodeURIComponent(name)}${eager && index === 0 ? '&eager' : ''}`,
        );

        return `{...${code},name:${JSON.stringify(name)},label:${JSON.stringify(label)},live:__live(${component})}`;
      });

      expression(demos[demoIndex].node, 'variants', `[${variants.join(',')}]`);
    });

    if (statements.length) {
      const value = statements.join('\n');
      tree.children.unshift({ type: 'mdxjsEsm', value, data: { estree: program(value) } });
    }
  };
};

function readLinks(input: string, loader: DocsLoader): Record<string, string> {
  if (isPending(input)) {
    loader.addMissingDependency(input);

    return {};
  }

  loader.addDependency(input);

  try {
    const value: unknown = JSON.parse(readFileSync(input, 'utf8'));

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(`Invalid type links in ${input}.`);
    }

    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`Missing ${input}. Run "docs-kit generate --types".`);
    }

    throw error;
  }
}

export const rehypeTypeLinks: Plugin<[Options], HastRoot> = function rehypeTypeLinks({
  config,
  loader,
}) {
  return (tree) => {
    let links: Record<string, string> | undefined;
    visit(tree, (node) => {
      if (node.type !== 'element') {
        return undefined;
      }

      if (node.tagName === 'a' || node.tagName === 'pre') {
        return SKIP;
      }

      if (
        node.tagName !== 'code' ||
        node.children.length !== 1 ||
        node.children[0].type !== 'text'
      ) {
        return undefined;
      }

      const name = node.children[0].value;

      if (!links) {
        links = readLinks(path.join(config.generatedDir, 'links.json'), loader);
      }

      if (Object.hasOwn(links, name)) {
        node.children = [
          {
            type: 'element',
            tagName: 'a',
            properties: { href: links[name] },
            children: node.children,
          },
        ];
      }

      return SKIP;
    });
  };
};
