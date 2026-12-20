import path from 'node:path';
import type { Heading, Paragraph, Parent, Root, RootContent } from 'mdast';
import { unified } from 'unified';
import type { Plugin } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMdx from 'remark-mdx';
import remarkStringify from 'remark-stringify';
import { normalizeConfig } from '../core/config.js';
import type { DocsConfig, NormalizedConfig } from '../core/config.js';
import { attributes, isMdxElement, readMetadata, readReference } from './metadata.js';
import type { MdxElement } from './metadata.js';
import { variantsFor, collectDemo } from '../demo/collectDemo.js';
import { serializeReference, serializeReferenceExtras } from '../reference/markdown.js';
import { getTypesPath, referenceKey } from '../reference/paths.js';
import { readSnapshot } from '../reference/readSnapshot.js';
import type { ReferenceSnapshot } from '../reference/types.js';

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

type MarkdownOptions = DocsConfig & {
  tree?: Root;
  snapshots?: Map<string, ReferenceSnapshot>;
};

const parser = unified().use(remarkParse).use(remarkMdx).use(remarkGfm);

export function parsePage(source: string, file: string): Root {
  return parser.parse({ value: source, path: file });
}

function paragraph(value: string): Paragraph {
  return { type: 'paragraph', children: [{ type: 'text', value }] };
}

function heading(depth: Heading['depth'], value: string): Heading {
  return { ...paragraph(value), type: 'heading', depth };
}

const demo: MarkdownSerializer = async (node, { file, config }) => {
  const { src } = attributes(node);

  if (typeof src !== 'string') {
    throw new Error('Demo needs a relative src path');
  }

  const variants = await variantsFor(path.resolve(path.dirname(file), src), config);

  const demos = await Promise.all(
    variants.reverse().map(async ({ name, label, entry, markdownFirstFile }) => {
      const { files } = await collectDemo(entry, config.repoRoot, {
        root: config.root,
        sharedDemoFileName: config.sharedDemoFileName,
      });

      const first = files.findIndex((item) => item.name === markdownFirstFile);

      if (first > 0) {
        files.unshift(...files.splice(first, 1));
      }

      return { name, label, files };
    }),
  );

  const output: RootContent[] = [heading(2, 'Demo')];

  for (const { name, label, files } of demos) {
    const title = name === 'Tailwind' ? 'Tailwind' : label;
    const style = name === 'Tailwind' ? 'Tailwind CSS' : label;
    output.push(
      heading(3, title),
      paragraph(`This example shows how to implement the component using ${style}.`),
    );

    for (const item of files) {
      output.push({
        type: 'code',
        lang: item.language,
        value: `/* ${item.name} */\n${item.source}`,
      });
    }
  }

  return output;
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

const serializers: NonNullable<DocsConfig['serializers']> = {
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

const serialize: Plugin<[SerializerContext], Root> = function serialize(context) {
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

    if (isMdxElement(node) && node.name) {
      const handler = context.config.serializers?.[node.name] ?? serializers[node.name];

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

  for (const node of tree.children) {
    if (isMdxElement(node) && node.name === 'Reference') {
      const { of } = readReference(node);

      if (of !== undefined) {
        lastReferences.set(of, node);
      }
    }
  }

  const processor = unified()
    .use(remarkMdx)
    .use(remarkGfm)
    .use(serialize, { file, config, lastReferences, snapshots: options.snapshots ?? new Map() })
    .use(options.remarkPlugins ?? [])
    .use(remarkStringify, {
      bullet: '-',
      emphasis: '*',
      strong: '*',
      fences: true,
      listItemIndent: 'one',
      rule: '-',
    });

  const result = await processor.run(tree, { path: file, value: source });

  return { title, subtitle, description, markdown: processor.stringify(result) };
}
