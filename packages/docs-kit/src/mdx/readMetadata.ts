import type { Node } from 'estree';
import type { Root, RootContent } from 'mdast';
import type { MdxJsxFlowElement, MdxJsxTextElement } from 'mdast-util-mdx';
import { toString } from 'mdast-util-to-string';
import { visit } from 'unist-util-visit';

export type MdxElement = MdxJsxFlowElement | MdxJsxTextElement;

type LiteralValue =
  string | boolean | number | bigint | RegExp | null | undefined | LiteralValue[] | LiteralRecord;

interface LiteralRecord {
  [key: string]: LiteralValue;
}

export interface DocumentMetadata extends LiteralRecord {
  title: string;
  subtitle: string;
  description: string;
  keywords?: string | string[];
  audience?: string;
  tags?: string[];
  explicit?: boolean;
}

export function literal(node: Node | null | undefined): LiteralValue {
  if (node?.type === 'Literal') {
    return node.value;
  }

  if (node?.type === 'ArrayExpression') {
    return node.elements.map(literal);
  }

  if (node?.type === 'ObjectExpression') {
    return Object.fromEntries(
      node.properties
        .filter((prop) => prop.type === 'Property')
        .map(({ key, value }): [string, LiteralValue] => {
          if (key.type === 'Identifier') {
            return [key.name, literal(value)];
          }

          return [String(key.type === 'Literal' ? key.value : undefined), literal(value)];
        }),
    );
  }

  return undefined;
}

export function isMdxElement(node: Root | RootContent): node is MdxElement {
  return node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement';
}

export function attributes(node: MdxElement): LiteralRecord {
  return Object.fromEntries(
    node.attributes.flatMap((attribute): [string, LiteralValue][] => {
      if (attribute.type !== 'mdxJsxAttribute' || !attribute.name) {
        return [];
      }

      const { name, value } = attribute;

      if (value === null || typeof value === 'string') {
        return [[name, value ?? true]];
      }

      const statement = value?.data?.estree?.body[0];

      return [
        [
          name,
          statement?.type === 'ExpressionStatement' ? literal(statement.expression) : undefined,
        ],
      ];
    }),
  );
}

function stringValue(value: LiteralValue): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function stringList(value: LiteralValue): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? value
    : undefined;
}

export function readReference(node: MdxElement) {
  const { of, name, part, anchor, hideDescription, showAdditionalTypes } = attributes(node);

  return {
    of: stringValue(of),
    name: stringValue(name),
    part: stringValue(part),
    anchor: stringValue(anchor),
    hideDescription: typeof hideDescription === 'boolean' ? hideDescription : undefined,
    showAdditionalTypes: stringList(showAdditionalTypes),
  };
}

function isRecord(value: LiteralValue): value is LiteralRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof RegExp)
  );
}

function mergeMetadata(metadata: DocumentMetadata, value: LiteralValue) {
  if (!isRecord(value)) {
    Object.assign(metadata, { audience: undefined, explicit: true });

    return;
  }

  const { title, subtitle, description, keywords, other } = value;
  Object.assign(metadata, value, {
    title: stringValue(title) ?? metadata.title,
    subtitle: stringValue(subtitle) ?? metadata.subtitle,
    description: stringValue(description) ?? metadata.description,
    audience: isRecord(other) ? stringValue(other.audience) : undefined,
    tags: isRecord(other) ? stringList(other.tags) : undefined,
    explicit: true,
  });

  if (keywords !== undefined) {
    metadata.keywords = stringValue(keywords) ?? stringList(keywords);
  }
}

export function readMetadata(tree: Root): DocumentMetadata {
  const metadata: DocumentMetadata = { title: '', subtitle: '', description: '' };
  visit(tree, (node) => {
    if (node.type === 'heading' && node.depth === 1 && !metadata.title) {
      metadata.title = toString(node);
    }

    if (isMdxElement(node)) {
      if (node.name === 'Subtitle') {
        metadata.subtitle = toString(node);
      }

      if (node.name === 'Meta') {
        const { name, content } = attributes(node);

        if (typeof content === 'string') {
          if (name === 'description') {
            metadata.description = content;
          }

          if (name === 'keywords') {
            metadata.keywords = content.split(',').map((word) => word.trim());
          }
        }
      }
    }

    if (node.type !== 'mdxjsEsm') {
      return;
    }

    for (const statement of node.data?.estree?.body ?? []) {
      if (
        statement.type !== 'ExportNamedDeclaration' ||
        statement.declaration?.type !== 'VariableDeclaration'
      ) {
        continue;
      }

      for (const item of statement.declaration.declarations) {
        if (item.id.type === 'Identifier' && item.id.name === 'metadata') {
          mergeMetadata(metadata, literal(item.init));
        }
      }
    }
  });

  return metadata;
}
