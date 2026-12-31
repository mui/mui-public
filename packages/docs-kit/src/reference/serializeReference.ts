import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import type {
  Heading,
  InlineCode,
  Paragraph,
  PhrasingContent,
  RootContent,
  Table,
  TableCell,
  TableRow,
  Text,
} from 'mdast';
import type {
  AdditionalType,
  ReferenceMethod,
  ReferencePart,
  ReferenceRow,
  ReferenceSupplement,
} from './referenceTypes.js';

interface ReferenceOptions {
  anchor?: string;
  hideDescription?: boolean;
}

const markdown = unified().use(remarkParse).use(remarkGfm);
const text = (value: string): Text => ({ type: 'text', value });

const code = (value?: string): InlineCode | Text =>
  value ? { type: 'inlineCode', value } : text('-');

const heading = (value: string): Heading => ({
  type: 'heading',
  depth: 3,
  children: [text(value)],
});

const label = (value: string): Paragraph => ({
  type: 'paragraph',
  children: [{ type: 'strong', children: [text(`${value}:`)] }],
});

const cell = (children: PhrasingContent[]): TableCell => ({ type: 'tableCell', children });

const row = (children: PhrasingContent[][]): TableRow => ({
  type: 'tableRow',
  children: children.map(cell),
});

function description(value?: string): RootContent[] {
  return markdown.parse(value ?? '').children;
}

function listCell(block: RootContent): PhrasingContent[] {
  if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'tableCell') {
    return block.children;
  }

  if (block.type === 'list') {
    return block.children.flatMap((item) => [
      { type: 'html', value: '* ' },
      ...item.children.flatMap(listCell),
    ]);
  }

  if (
    block.type === 'blockquote' ||
    block.type === 'footnoteDefinition' ||
    block.type === 'table' ||
    block.type === 'tableRow'
  ) {
    return block.children.flatMap(listCell);
  }

  if (block.type === 'code' || block.type === 'html') {
    const value = block.value.replace(/\s*\n\s*/g, ' ');

    return [block.type === 'code' ? code(value) : text(value)];
  }

  return [];
}

function descriptionCell(value?: string): PhrasingContent[] {
  const parsed = description(value);

  return parsed.flatMap((block, index) => {
    const children =
      block.type === 'list'
        ? block.children.flatMap((item) => item.children.flatMap(listCell))
        : listCell(block);

    return index > 0 ? [text(' '), ...children] : children;
  });
}

function example(value: string): RootContent[] {
  return value.includes('```') ? description(value) : [{ type: 'code', lang: 'typescript', value }];
}

function fullType({ type, detailedType }: ReferenceRow) {
  return detailedType ?? type;
}

function table(headers: string[], rows: PhrasingContent[][][]): Table {
  return {
    type: 'table',
    align: headers.map(() => 'left'),
    children: [row(headers.map((header) => [text(header)])), ...rows.map(row)],
  };
}

function addRows(
  children: RootContent[],
  title: string,
  rows: readonly ReferenceRow[] | Record<string, ReferenceRow>,
  nameLabel: string,
  defaultLabel?: 'Default' | 'Modifiers',
) {
  const entries = Object.values(rows);

  if (!entries.length) {
    return;
  }

  const headers = [nameLabel, 'Type', ...(defaultLabel ? [defaultLabel] : []), 'Description'];
  children.push(
    label(title),
    table(
      headers,
      entries.map((entry) => {
        const defaultValue =
          defaultLabel === 'Modifiers'
            ? [entry.isStatic && 'static', entry.readonly && 'readonly'].filter(Boolean).join(', ')
            : entry.defaultValue;

        return [
          [
            nameLabel === 'Variable'
              ? code(entry.name)
              : text(`${entry.name}${entry.optional === false && nameLabel === 'Prop' ? '*' : ''}`),
          ],
          [code(fullType(entry))],
          ...(defaultLabel
            ? [
                [
                  defaultLabel === 'Modifiers' && defaultValue
                    ? text(defaultValue)
                    : code(defaultValue),
                ],
              ]
            : []),
          descriptionCell([entry.description, entry.see].filter(Boolean).join('\n\n')),
        ];
      }),
    ),
  );

  for (const entry of entries) {
    if (entry.examples) {
      children.push(
        {
          type: 'paragraph',
          children: [
            { type: 'strong', children: [code(entry.name), text(` ${nameLabel} Example:`)] },
          ],
        },
        ...entry.examples.flatMap(example),
      );
    }
  }
}

function addAdditional(
  children: RootContent[],
  additionalTypes: readonly AdditionalType[],
  options: ReferenceOptions,
) {
  for (const entry of additionalTypes) {
    children.push(heading(entry.label), ...description(entry.description));

    if (entry.reExportOf) {
      const part = entry.reExportOf.split('.').at(-1) ?? entry.reExportOf;
      children.push({
        type: 'paragraph',
        children: [
          text('Re-export of '),
          {
            type: 'link',
            url: options.anchor ? `#${options.anchor}` : '#api-reference',
            children: [text(part)],
          },
          text(' props.'),
        ],
      });
    } else if (entry.code) {
      children.push({ type: 'code', lang: 'typescript', value: entry.code });
    }
  }
}

function methodOverloads(method: ReferenceMethod) {
  return method.signatures
    .map((signature) => {
      const parameters = signature.parameters
        .map(
          (parameter) =>
            `${parameter.name}${parameter.optional ? '?' : ''}: ${fullType(parameter)}`,
        )
        .join(', ');

      return `${method.name}(${parameters}): ${signature.returnValue.type}`;
    })
    .join('\n');
}

export function serializeReference(
  data: ReferencePart,
  options: ReferenceOptions = {},
): RootContent[] {
  const part = data.name.split('.').at(-1);
  const children = options.hideDescription ? [] : description(data.description);

  if (data.kind === 'component') {
    addRows(children, `${part} Props`, data.props, 'Prop', 'Default');
    addRows(children, `${part} Data Attributes`, data.dataAttributes, 'Attribute');
    addRows(children, `${part} CSS Variables`, data.cssVariables, 'Variable');
  }

  if (data.kind === 'function') {
    const callableLabel = data.name.includes('.') ? '' : `${part} `;

    for (const signature of data.signatures) {
      addRows(
        children,
        `${callableLabel}Parameters`,
        signature.expandedProperties ?? signature.parameters,
        'Parameter',
      );

      if (signature.returnValue.properties) {
        addRows(
          children,
          `${callableLabel}Return Value`,
          signature.returnValue.properties,
          'Property',
        );
      } else {
        children.push(label(`${callableLabel}Return Value`), {
          type: 'code',
          lang: 'typescript',
          value: signature.returnValue.type,
        });
      }
    }
  }

  if (data.kind === 'class') {
    addRows(children, 'Constructor Parameters', data.constructorParameters, 'Parameter');
    addRows(children, 'Properties', data.properties, 'Property', 'Modifiers');
    const methods = Object.values(data.methods);

    if (methods.length) {
      children.push(label('Methods'));

      for (const method of methods) {
        children.push(
          {
            type: 'paragraph',
            children: [{ type: 'strong', children: [text(method.name)] }],
          },
          { type: 'code', lang: 'typescript', value: methodOverloads(method) },
          ...description(method.description),
        );
      }
    }
  }

  addAdditional(children, data.additionalTypes, options);

  return children;
}

export function serializeReferenceExtras(
  snapshot: Partial<ReferenceSupplement>,
  options: ReferenceOptions = {},
): RootContent[] {
  const nodes: RootContent[] = [];

  for (const entry of Object.values(snapshot.extras ?? {})) {
    const part = entry.name.split('.').at(-1) ?? entry.name;
    nodes.push(heading(part), ...serializeReference(entry, options));
  }

  if (snapshot.additionalTypes?.length) {
    nodes.push({ ...heading('Additional Types'), depth: 2 });
    addAdditional(nodes, snapshot.additionalTypes, options);
  }

  return nodes;
}
