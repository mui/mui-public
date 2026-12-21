import path from 'node:path';
import type { Root } from 'mdast';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import { createHeadingSlugger, slugify } from '../mdx/headingSlug.js';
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

const markdown = unified().use(remarkStringify);

type SearchHeading = SearchPage['sections'][number];

type SearchPart = NonNullable<SearchPage['parts']>[number];

type TypeAnchors = Record<string, string[]>;

type SearchConfig = Pick<DocsConfig, 'pageUrl'> & {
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

export function headingTree(tree: Root, url: string): HeadingTree {
  const sections: SearchHeading[] = [];
  const stack: (SearchHeading & { depth: number })[] = [];
  const headingSlug = createHeadingSlugger();
  const references: HeadingReference[] = [];

  visit(tree, (node, _, container) => {
    if (container === tree && node.type === 'mdxJsxFlowElement' && node.name === 'Reference') {
      const { of, ...props } = readReference(node);

      if (of !== undefined) {
        references.push({ of, ...props, line: node.position?.start.line, heading: stack.at(-1) });
      }
    }

    if (node.type !== 'heading') {
      return;
    }

    const { title, id, tag } = headingSlug(node);

    if (container !== tree) {
      return;
    }

    while ((stack.at(-1)?.depth ?? 0) >= node.depth) {
      stack.pop();
    }

    const parent = stack.at(-1);

    const heading: SearchHeading = {
      title,
      url: `${url}#${id}`,
      children: [],
    };

    if (tag) {
      heading.tags = [tag];
    }

    if (parent && parent.depth > 1) {
      parent.children.push(heading);
    } else if (node.depth > 1) {
      sections.push(heading);
    }

    stack.push({ ...heading, depth: node.depth });
  });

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
    const { sections, references } = headingTree(tree, url);

    const page = {
      title,
      url,
      slug: slugify(title),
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
