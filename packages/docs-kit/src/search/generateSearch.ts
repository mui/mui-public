import path from 'node:path';
import { toString } from 'mdast-util-to-string';
import type { Root } from 'mdast';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';
import type { DocsConfig } from '../docsConfig.js';
import { readMetadata, readReference } from '../mdx/readMetadata.js';
import type { DocumentMetadata } from '../mdx/readMetadata.js';
import { ADDITIONAL_PART, getTypesPath, referenceKey } from '../reference/snapshotKeys.js';
import { readSnapshot } from '../reference/readSnapshot.js';
import type {
  AdditionalType,
  ReferenceInput,
  ReferencePart,
  ReferenceRow,
  ReferenceSnapshot,
} from '../reference/referenceTypes.js';
import type { SearchPage } from './searchTypes.js';

const HEADING_TAG = /\s+\[(New|Preview)\]\s*$/;
const markdown = unified().use(remarkStringify);

type SearchHeading = SearchPage['sections'][number];

type SearchPart = NonNullable<SearchPage['parts']>[number];

type TypeAnchors = Record<string, string[]>;

type HeadingSlug = NonNullable<DocsConfig['slugifyHeading']>;

type SearchConfig = Pick<DocsConfig, 'pageUrl' | 'slugifyHeading'> & {
  root: string;
  generatedDir?: string;
  scope?: 'pages' | 'all';
};

export interface HeadingReference extends Pick<ReferenceInput, 'of' | 'name' | 'part' | 'line'> {
  hideDescription?: boolean;
  showAdditionalTypes?: string[];
  heading?: SearchHeading;
}

type TypeNames = Pick<AdditionalType, 'name' | 'aliases'>;

function emptyAnchors() {
  const anchors: TypeAnchors = {};
  Object.setPrototypeOf(anchors, null);

  return anchors;
}

function readDescription(tree: Root, metadata: DocumentMetadata) {
  for (const node of tree.children) {
    if (node.type === 'mdxJsxFlowElement' && node.name === 'Subtitle') {
      return markdown.stringify({ type: 'root', children: node.children }).trim();
    }
  }

  return metadata.subtitle || metadata.description;
}

export function slugify(title: string) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function pageUrl(root: string, file: string) {
  const segments = path.relative(root, file).split(path.sep);
  const start = segments.indexOf('app') + 1;

  return `/${segments
    .slice(start, -1)
    .filter((segment) => !segment.startsWith('('))
    .join('/')}`;
}

interface HeadingTree {
  sections: SearchHeading[];
  references: HeadingReference[];
}

export function headingTree(tree: Root, url: string, slugifyHeading: HeadingSlug): HeadingTree {
  const sections: SearchHeading[] = [];
  const stack: (SearchHeading & { depth: number })[] = [];
  const used = new Set<string | number>();
  const references: HeadingReference[] = [];

  for (const node of tree.children) {
    if (node.type === 'mdxJsxFlowElement' && node.name === 'Reference') {
      const { of, ...props } = readReference(node);

      if (of !== undefined) {
        references.push({ of, ...props, line: node.position?.start.line, heading: stack.at(-1) });
      }
    }

    if (node.type !== 'heading') {
      continue;
    }

    const text = toString(node);
    const tag = node.depth > 1 ? HEADING_TAG.exec(text) : null;
    const title = tag ? text.slice(0, tag.index) : text;

    while ((stack.at(-1)?.depth ?? 0) >= node.depth) {
      stack.pop();
    }

    const base = slugifyHeading(title, []);
    const properties = node.data?.hProperties;

    const value =
      typeof properties === 'object' && properties !== null && 'id' in properties
        ? properties.id
        : undefined;

    const explicitId = typeof value === 'string' || typeof value === 'number' ? value : undefined;
    let id = explicitId ?? base;

    if (!explicitId) {
      for (let suffix = 1; used.has(id); suffix += 1) {
        id = `${base}-${suffix}`;
      }
    }

    used.add(id);

    const parent = stack.at(-1);
    const contextual = slugifyHeading(title, stack.map((heading) => heading.title).reverse());

    const heading: SearchHeading = {
      title,
      url: `${url}#${contextual === base ? id : contextual}`,
      children: [],
    };

    if (tag) {
      heading.tags = [tag[1]];
    }

    if (parent && parent.depth > 1) {
      parent.children.push(heading);
    } else if (node.depth > 1) {
      sections.push(heading);
    }

    stack.push({ ...heading, depth: node.depth });
  }

  return { sections, references };
}

function indexPart(
  entry: ReferencePart,
  title: string,
  url: string,
  visibility: 'rendered' | 'unrendered',
): SearchPart {
  const [, parentAnchor = ''] = url.split('#');

  const rows = (values?: Record<string, ReferenceRow>) => {
    const items = Object.values(values ?? {});

    if (items.length === 0) {
      return undefined;
    }

    return Object.fromEntries(
      items.map(({ name, id }) => [name, visibility === 'rendered' ? id : parentAnchor]),
    );
  };

  const parameters = ('signatures' in entry ? entry.signatures : []).flatMap((signature) =>
    signature.parameters.map(({ name, id }) => [
      name,
      visibility === 'rendered' && !signature.expandedProperties ? id : parentAnchor,
    ]),
  );

  return {
    title,
    url,
    props: rows('props' in entry ? entry.props : undefined),
    dataAttributes: rows('dataAttributes' in entry ? entry.dataAttributes : undefined),
    cssVariables: rows('cssVariables' in entry ? entry.cssVariables : undefined),
    parameters: parameters.length ? Object.fromEntries(parameters) : undefined,
  };
}

function getApi(
  config: SearchConfig,
  references: HeadingReference[],
  url: string,
  sections: SearchHeading[],
  snapshots: Map<string, ReferenceSnapshot>,
  knownTypes: TypeAnchors | undefined,
  modules: Partial<Record<string, ReferenceSnapshot>>,
) {
  const parts: SearchPart[] = [];
  const sources = new Set<ReferenceSnapshot>();

  const fallback =
    sections.find((heading) => heading.title.toLowerCase() === 'api reference')?.url ?? url;

  const types: TypeAnchors = knownTypes ?? emptyAnchors();
  const indexedTypes = new Set(Object.values(types).flat());

  function addTypes(entries: TypeNames[] | undefined, href: string) {
    const [, anchor = ''] = href.split('#');

    for (const { name, aliases } of entries ?? []) {
      for (const label of [name, ...aliases]) {
        if (!indexedTypes.has(label)) {
          indexedTypes.add(label);
          types[anchor] ??= [];
          types[anchor].push(label);
        }
      }
    }
  }

  for (const { of, name, part, heading } of references) {
    let snapshot: ReferenceSnapshot | undefined = modules[of] ?? snapshots.get(of);

    if (!snapshot) {
      if (!config.generatedDir) {
        throw new Error(`Missing generated directory for API search data for ${of}`);
      }

      snapshot = readSnapshot(getTypesPath(config.generatedDir, of));
      snapshots.set(of, snapshot);
    }

    sources.add(snapshot);
    const entry = snapshot.parts[referenceKey(name, part)];

    if (!entry) {
      throw new Error(`Missing API search data for ${of}${part ? ` (${part})` : ''}`);
    }

    if (part !== ADDITIONAL_PART) {
      parts.push(indexPart(entry, part ?? entry.name, heading?.url ?? fallback, 'rendered'));
    }
  }

  for (const snapshot of sources) {
    addTypes(snapshot.additionalTypes, fallback);

    for (const [title, entry] of Object.entries(snapshot.extras ?? {})) {
      const [, part = title] = title.split('.');
      parts.push(indexPart(entry, part, fallback, 'unrendered'));
      addTypes(entry.additionalTypes, fallback);
    }
  }

  return { parts, types };
}

export function generateSearch(
  config: SearchConfig,
  pages: { file: string; tree: Root }[],
  links: Record<string, string> = {},
  modules: Partial<Record<string, ReferenceSnapshot>> = {},
): SearchPage[] {
  const getUrl = config.pageUrl ?? ((file) => pageUrl(config.root, file));
  const slugifyHeading = config.slugifyHeading ?? slugify;
  const snapshots = new Map<string, ReferenceSnapshot>();
  const typesByPage = new Map<string, TypeAnchors>();

  for (const [name, href] of Object.entries(links)) {
    const [url, anchor = ''] = href.split('#');
    const anchors: TypeAnchors = typesByPage.get(url) ?? emptyAnchors();
    anchors[anchor] ??= [];
    anchors[anchor].push(name);
    typesByPage.set(url, anchors);
  }

  return pages.map(({ file, tree }) => {
    const url = getUrl(file);
    const metadata = readMetadata(tree);
    const title = metadata.title || url;
    const { sections, references } = headingTree(tree, url, slugifyHeading);

    const page = {
      title,
      url,
      slug: slugifyHeading(title, []),
      description: readDescription(tree, metadata),
      keywords: metadata.keywords,
      audience: metadata.audience,
      tags: metadata.tags,
      sections,
    };

    if (config.scope === 'pages') {
      return page;
    }

    const api = getApi(config, references, url, sections, snapshots, typesByPage.get(url), modules);

    return { ...page, ...api };
  });
}
