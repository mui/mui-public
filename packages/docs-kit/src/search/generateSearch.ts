import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Root } from 'mdast';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';
import { visit } from 'unist-util-visit';
import { normalizeConfig } from '../docsConfig.js';
import type { DocsConfig, NormalizedConfig } from '../docsConfig.js';
import { createHeadingSlugger, slugify } from '../mdx/headingSlug.js';
import { parsePage } from '../mdx/parsePage.js';
import { isMdxElement, readMetadata, readReference } from '../mdx/readMetadata.js';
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

interface HeadingReference extends ReferenceInput {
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

interface HeadingTree {
  sections: SearchHeading[];
  references: HeadingReference[];
}

function headingTree(
  tree: Root,
  url: string,
  getHeadingId?: DocsConfig['getHeadingId'],
): HeadingTree {
  const sections: SearchHeading[] = [];
  const stack: (SearchHeading & { depth: number })[] = [];
  const headingSlug = createHeadingSlugger(getHeadingId);
  const references: HeadingReference[] = [];

  visit(tree, (node, _, container) => {
    if (isMdxElement(node) && node.name === 'Reference') {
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
  generatedDir: string,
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
      snapshot = readSnapshot(getTypesPath(generatedDir, of));
      snapshots.set(of, snapshot);
    }

    sources.add(snapshot);
    const key = referenceKey(name, part);
    const entry = Object.hasOwn(snapshot.parts, key) && snapshot.parts[key];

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

interface SourcePage {
  file?: string;
  source: string;
  tree: Root;
  page: SearchPage;
  references: HeadingReference[];
}

export function readPages(
  { root, pages = [], getHeadingId }: NormalizedConfig,
  previous?: { sources: SourcePage[]; changed: Set<string> },
): Promise<SourcePage[]> {
  return Promise.all(
    pages.map(async ({ file, url, title: pageTitle, group }, index) => {
      if (typeof url !== 'string' || !url.trim()) {
        throw new Error(`Missing public URL for ${file ?? pageTitle}`);
      }

      const filename = file === undefined ? undefined : path.resolve(root, file);

      if (previous && !(filename && previous.changed.has(filename))) {
        return previous.sources[index];
      }

      const source = filename ? await readFile(filename, 'utf8') : '';
      const tree = parsePage(source, filename ?? url);
      const metadata = readMetadata(tree);
      const title = pageTitle || metadata.title || url;
      const { sections, references } = headingTree(tree, url, getHeadingId);

      const page = {
        title,
        url,
        group,
        slug: slugify(title),
        description: readDescription(tree, metadata),
        keywords: metadata.keywords,
        audience: metadata.audience,
        tags: metadata.tags,
        sections,
      };

      return {
        file: filename,
        source,
        tree,
        page,
        references: references.map((ref) => ({
          ...ref,
          file: filename,
          url,
          anchor: ref.heading?.url.split('#')[1],
        })),
      };
    }),
  );
}

export function addSearchApi(
  sources: SourcePage[],
  generatedDir: string,
  links: Record<string, string>,
  modules: Partial<Record<string, ReferenceSnapshot>>,
): SearchPage[] {
  const snapshots = new Map<string, ReferenceSnapshot>();
  const typesByPage = new Map<string, TypeAnchors>();

  for (const [name, href] of Object.entries(links)) {
    const [url, anchor = ''] = href.split('#');
    const anchors: TypeAnchors = typesByPage.get(url) ?? emptyAnchors();
    anchors[anchor] ??= [];
    anchors[anchor].push(name);
    typesByPage.set(url, anchors);
  }

  return sources.map(({ page, references }) => {
    const api = getApi(
      generatedDir,
      references,
      page.url,
      page.sections,
      snapshots,
      typesByPage.get(page.url),
      modules,
    );

    return { ...page, ...api };
  });
}

export async function generateSearch(
  options: DocsConfig & { scope?: 'pages' | 'all' },
  links: Record<string, string> = {},
  modules: Partial<Record<string, ReferenceSnapshot>> = {},
): Promise<SearchPage[]> {
  const config = normalizeConfig(options, options.root);
  const sources = await readPages(config);

  if (options.scope === 'pages') {
    return sources.map(({ page }) => page);
  }

  return addSearchApi(sources, config.generatedDir, links, modules);
}
