import { create, insertMultiple, search } from 'zbsearch';
import type { SearchPage } from './searchTypes.js';
import type { SearchResult, SearchResults } from './useSearch.js';

const LIMIT = 20;
const MAX_PER_GROUP = 5;
const BREADCRUMB = ' ‣ ';
const EXACT_WEIGHT = 3;
const PAGE_TITLE_WEIGHT = 3;
const HEADING_START_WEIGHT = 4;
const PAGES_GROUP = 'Pages';

function scoreMatch(entry: Entry, query: string, score: number) {
  const term = query.toLowerCase();
  const exactName = entry.name.toLowerCase() === term;
  const exactPage = entry.page.toLowerCase() === term;
  const titleWeight = entry.type === 'page' ? PAGE_TITLE_WEIGHT : 1;

  const startsWithTerm =
    entry.type === 'heading' && entry.name.toLowerCase().startsWith(`${term} `);

  if (startsWithTerm) {
    return score * HEADING_START_WEIGHT;
  }

  return score * titleWeight * (exactName || exactPage ? EXACT_WEIGHT : 1);
}

const schema = {
  name: 'string',
  slug: 'string',
  page: 'string',
  keywords: 'string[]',
  description: 'string',
  terms: 'string[]',
  props: 'string',
} as const;

type Entry = SearchResult & {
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
    entries.push({
      id: `heading:${heading.url}`,
      slug: heading.url.split('#')[1],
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
      ({ id, name, slug, page, keywords, description, terms, props }) => ({
        id,
        name,
        slug,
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
      const { hits } = await search(db, {
        term: query,
        tolerance: 0,
        limit: entryById.size,
        boost: { name: 12, page: 5, description: 1, keywords: 2, terms: 1 },
      });

      const ranked = hits
        .flatMap(({ id, score }) => {
          const entry = entryById.get(id);

          return entry ? [{ entry, score: scoreMatch(entry, query, score) }] : [];
        })
        .sort((a, b) => b.score - a.score);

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
