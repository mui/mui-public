import path from 'node:path';
import type { Paragraph, Parent, Root, RootContent } from 'mdast';
import { unified } from 'unified';
import type { PluggableList, Plugin } from 'unified';
import { visit } from 'unist-util-visit';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkStringify from 'remark-stringify';
import { normalizeConfig } from '../docsConfig.js';
import type { DocsConfig, NormalizedConfig } from '../docsConfig.js';
import { parsePage } from './parsePage.js';
import { attributes, isMdxElement, readMetadata, readReference } from './readMetadata.js';
import type { MdxElement } from './readMetadata.js';
import { parseMarkers } from '../codeBlock/parseMarkers.js';
import { collectDemo } from '../demo/collectDemo.js';
import { variantsFor } from '../demo/resolveVariants.js';
import { serializeReference, serializeReferenceExtras } from '../reference/serializeReference.js';
import { getTypesPath, referenceKey } from '../reference/snapshotKeys.js';
import { readSnapshot } from '../reference/readSnapshot.js';
import type { ReferenceSnapshot } from '../reference/referenceTypes.js';

interface SerializerContext {
  file: string;
  config: NormalizedConfig;
  snapshots: Map<string, ReferenceSnapshot>;
  lastReferences: Map<string, MdxElement>;
}

export type MarkdownSerializer = (
  node: MdxElement,
  context: SerializerContext,
) => RootContent[] | Promise<RootContent[]>;

export type MarkdownOptions = DocsConfig & {
  serializers?: Record<string, MarkdownSerializer>;
  remarkPlugins?: PluggableList;
  tree?: Root;
  snapshots?: Map<string, ReferenceSnapshot>;
};

function paragraph(value: string): Paragraph {
  return { type: 'paragraph', children: [{ type: 'text', value }] };
}

const demo: MarkdownSerializer = async (node, { file, config }) => {
  const { src } = attributes(node);

  if (typeof src !== 'string') {
    throw new Error('Demo needs a relative src path');
  }

  const variants = await variantsFor(path.resolve(path.dirname(file), src), config);

  const demos = await Promise.all(
    variants.map(async ({ label, entry }) => {
      const { files } = await collectDemo(entry, config);

      return files.map((item) => ({
        type: 'code' as const,
        lang: item.language,
        meta: variants.length > 1 ? `${label}/${item.name}` : item.name,
        value: item.source.replace(/(?:\r?\n)+$/, ''),
      }));
    }),
  );

  return demos.flat();
};

const reference: MarkdownSerializer = (node, { config, snapshots, lastReferences }) => {
  const props = readReference(node);
  const of = props.of ?? '';
  let snapshot = snapshots.get(of);

  if (!snapshot) {
    snapshot = readSnapshot(getTypesPath(config.generatedDir, of));
    snapshots.set(of, snapshot);
  }

  const { parts } = snapshot;
  const data = parts[referenceKey(props.name, props.part)];

  if (!data) {
    throw new Error(`Unknown reference ${of} ${props.part ?? ''}`);
  }

  const nodes = serializeReference(data, props);

  if (lastReferences.get(of) === node) {
    nodes.push(...serializeReferenceExtras(snapshot, props));
  }

  return nodes;
};

const serializers: NonNullable<MarkdownOptions['serializers']> = {
  Demo: demo,
  Reference: reference,
  Subtitle: () => [],
  Meta(node) {
    const { name, content } = attributes(node);

    return name === 'description' && typeof content === 'string' ? [paragraph(content)] : [];
  },
  CodeBlock(node) {
    const { source, language } = attributes(node);

    if (typeof source !== 'string') {
      throw new Error('CodeBlock needs a source string.');
    }

    return [
      { type: 'code', lang: typeof language === 'string' ? language : undefined, value: source },
    ];
  },
  link: () => [],
};

type SerializeOptions = SerializerContext & Pick<MarkdownOptions, 'serializers'>;

const serialize: Plugin<[SerializeOptions], Root> = function serialize(context) {
  async function replaceChildren<T extends Parent>(node: T): Promise<T> {
    const clone = { ...node };
    const parent: Parent = clone;
    const children = await Promise.all(node.children.map(replace));
    parent.children = children.flat();

    return clone;
  }

  async function replace(node: RootContent): Promise<RootContent[]> {
    if (node.type === 'mdxjsEsm') {
      return [];
    }

    if (node.type === 'code') {
      return [{ ...node, value: parseMarkers(node.value).source }];
    }

    if (isMdxElement(node) && node.name) {
      const handler = context.serializers?.[node.name] ?? serializers[node.name];

      if (typeof handler === 'function') {
        try {
          return await handler(node, context);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`${context.file}:${node.position?.start.line ?? 1}: ${message}`, {
            cause: error,
          });
        }
      }

      if (/^[A-Z]/.test(node.name)) {
        throw new Error(
          `${context.file}:${node.position?.start.line ?? 1}: Unknown component: ${node.name}`,
        );
      }
    }

    return ['children' in node ? await replaceChildren(node) : node];
  }

  return replaceChildren;
};

export async function mdxToMarkdown(source: string, file: string, options: MarkdownOptions = {}) {
  const config = normalizeConfig(options, options.root);
  const tree = options.tree ?? parsePage(source, file);
  const { title, subtitle, description } = readMetadata(tree);
  const lastReferences = new Map<string, MdxElement>();

  visit(tree, (node) => {
    if (!isMdxElement(node) || node.name !== 'Reference') {
      return;
    }

    const { of } = readReference(node);

    if (of !== undefined) {
      lastReferences.set(of, node);
    }
  });

  const processor = unified()
    .use(remarkMdx)
    .use(remarkGfm)
    .use(serialize, {
      file,
      config,
      lastReferences,
      snapshots: options.snapshots ?? new Map(),
      serializers: options.serializers,
    })
    .use(options.remarkPlugins ?? [])
    .use(remarkStringify, { bullet: '-', rule: '-' });

  const result = await processor.run(tree, { path: file, value: source });

  return { title, subtitle, description, markdown: processor.stringify(result) };
}
