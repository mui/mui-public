import { create, insertMultiple, search } from 'zbsearch';
import type { SearchPage, SearchResult, SearchResults } from './searchTypes.js';

const LIMIT = 20;
const MAX_PER_GROUP = 5;
const BREADCRUMB = ' ‣ ';
const PAGE_WEIGHT = 3;
const PAGES_GROUP = 'Pages';

// Ranking by field length favors parts with few props over earlier, equally relevant ones.
const RELEVANCE = { b: 0 };

const matchTiers = { exact: 0, start: 1, contains: 2, other: 3 };

function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/[-\s]+/g, ' ')
    .trim();
}

function matchTier(entry: Entry, term: string) {
  const labels = [entry.name, entry.title, entry.slug].map(normalize);

  if (labels.includes(term)) {
    return matchTiers.exact;
  }

  if (labels.some((label) => label.startsWith(term))) {
    return matchTiers.start;
  }

  return labels.some((label) => label.includes(term)) ? matchTiers.contains : matchTiers.other;
}

const schema = {
  name: 'string',
  path: 'string',
  page: 'string',
  keywords: 'string[]',
  description: 'string',
  terms: 'string[]',
  props: 'string',
} as const;

type Entry = SearchResult & {
  path: string;
  group: string;
  page: string;
  name: string;
  description: string;
  keywords: string[];
  terms: string[];
  props: string;
};

function addHeadings(
  entries: Entry[],
  page: SearchPage,
  headings: SearchPage['sections'],
  parents: string[],
  keywords: string[],
) {
  for (const heading of headings) {
    const titles = [...parents, heading.title];
    const slug = heading.url.split('#')[1];
    entries.push({
      id: `heading:${heading.url}`,
      slug,
      path: `${page.slug} ${slug}`,
      title: titles.join(BREADCRUMB),
      url: heading.url,
      type: 'heading',
      group: 'Sections',
      name: heading.title,
      page: page.title,
      description: page.description ?? '',
      keywords,
      terms: [],
      props: '',
    });
    addHeadings(entries, page, heading.children, titles, keywords);
  }
}

function apiTerms(part: NonNullable<SearchPage['parts']>[number], page: SearchPage) {
  const [, anchor = ''] = part.url.split('#');

  const types = Object.entries(page.types ?? {}).flatMap(([id, names]) => {
    if (id === anchor) {
      return names ?? [];
    }

    return names?.filter((name) => name.includes(`.${part.title}.`)) ?? [];
  });

  return [
    ...Object.keys(part.dataAttributes ?? {}),
    ...Object.keys(part.cssVariables ?? {}),
    ...Object.keys(part.parameters ?? {}),
    ...types,
  ];
}

export async function createSearchIndex(pages: SearchPage[], visibility: 'all' | 'public') {
  const db = create({ schema, components: { tokenizer: { stemming: true } } });
  const entries: Entry[] = [];
  const groups = new Map<string, SearchResult[]>();

  for (const page of pages) {
    if (visibility === 'public' && page.audience === 'private') {
      continue;
    }

    const result = {
      id: `page:${page.url}`,
      title: page.title,
      slug: page.slug,
      url: page.url,
      type: 'page' as const,
    };

    const keywords = typeof page.keywords === 'string' ? [page.keywords] : (page.keywords ?? []);
    const group = page.group ?? PAGES_GROUP;
    groups.set(group, [...(groups.get(group) ?? []), result]);
    entries.push({
      ...result,
      path: page.slug,
      group,
      name: page.title,
      page: '',
      description: page.description ?? '',
      keywords,
      terms: Object.values(page.types ?? {}).flatMap((names) => names ?? []),
      props: '',
    });

    addHeadings(entries, page, page.sections, [page.title], keywords);

    for (const part of page.parts ?? []) {
      const isStandalone = part.title.toLowerCase() === page.title.toLowerCase();
      entries.push({
        id: `api:${part.url}:${part.title}`,
        type: 'api',
        slug: part.url.split('#')[1] ?? page.slug,
        path: `${page.slug} ${part.title}`,
        title: isStandalone ? part.title : `${page.title}${BREADCRUMB}${part.title}`,
        url: part.url,
        group: 'API Reference',
        name: part.title,
        page: page.title,
        description: '',
        keywords: [],
        terms: apiTerms(part, page),
        props: Object.keys(part.props ?? {}).join(' '),
      });
    }
  }

  const defaultResults: SearchResults = Array.from(groups, ([group, items]) => ({ group, items }));

  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  await insertMultiple(
    db,
    Array.from(
      entryById.values(),
      ({ id, name, path, page, keywords, description, terms, props }) => ({
        id,
        name,
        path,
        page,
        keywords,
        description,
        terms,
        props,
      }),
    ),
  );

  return {
    defaultResults,
    async search(query: string): Promise<SearchResults> {
      const normalized = normalize(query);

      const { hits } = await search(db, {
        term: query,
        tolerance: 0,
        limit: entryById.size,
        boost: { name: 12, page: 5, description: 1, keywords: 2, terms: 1 },
        relevance: RELEVANCE,
      });

      const ranked = hits
        .flatMap(({ id, score }) => {
          const entry = entryById.get(id);

          if (!entry) {
            return [];
          }

          const weight = entry.type === 'page' ? PAGE_WEIGHT : 1;

          return [{ entry, tier: matchTier(entry, normalized), score: score * weight }];
        })
        .sort((a, b) => a.tier - b.tier || b.score - a.score);

      const groups = new Map<string, SearchResult[]>();
      let count = 0;

      for (const { entry, score } of ranked) {
        const items = groups.get(entry.group) ?? [];

        if (items.length === MAX_PER_GROUP) {
          continue;
        }

        const { id, title, slug, url, type } = entry;
        items.push({ id, title, slug, url, type, score });
        groups.set(entry.group, items);
        count += 1;

        if (count === LIMIT) {
          break;
        }
      }

      return Array.from(groups, ([group, items]) => ({ group, items }));
    },
  };
}
