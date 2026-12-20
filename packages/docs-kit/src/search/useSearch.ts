'use client';

import * as React from 'react';

export interface Sitemap {
  data: Record<string, { pages: SitemapPage[] }>;
}

export interface SitemapPage {
  title: string;
  slug: string;
  path: string;
  url: string;
  description?: string;
  keywords?: string | string[];
  tags?: string[];
  audience?: string;
  sections?: SearchHeading[];
  parts?: SearchPart[];
  types?: Record<string, string[] | undefined>;
}

interface SearchHeading {
  title: string;
  url: string;
  tags?: string[];
  children: SearchHeading[];
}

interface SearchPart {
  title: string;
  url: string;
  props?: Record<string, string | undefined>;
  dataAttributes?: Record<string, string | undefined>;
  cssVariables?: Record<string, string | undefined>;
  parameters?: Record<string, string | undefined>;
}

export interface SearchResult {
  id: string;
  title: string;
  slug: string;
  url: string;
  type: 'page' | 'heading' | 'api';
  score?: number;
}

export type SearchResults = { group: string; items: SearchResult[] }[];

interface SearchIndex {
  defaultResults: SearchResults;
  search: (query: string) => Promise<SearchResults>;
}

interface SearchOptions {
  sitemap: () => Promise<{ sitemap: Sitemap }>;
  query: string;
  visibility?: 'public' | 'all';
}

const emptyResults = { results: [] as SearchResults };

const indexes = new WeakMap<
  Sitemap,
  Partial<Record<NonNullable<SearchOptions['visibility']>, Promise<SearchIndex>>>
>();

function buildResultUrl(result: SearchResult) {
  return result.url;
}

export function useSearch({ sitemap, query, visibility = 'public' }: SearchOptions) {
  const [loaded, setLoaded] = React.useState<{
    sitemap: SearchOptions['sitemap'];
    visibility: SearchOptions['visibility'];
    index: SearchIndex;
  }>();

  const index =
    loaded?.sitemap === sitemap && loaded.visibility === visibility ? loaded.index : undefined;

  React.useEffect(() => {
    let active = true;
    void sitemap().then(async ({ sitemap: data }) => {
      const variants = indexes.get(data) ?? {};
      indexes.set(data, variants);
      variants[visibility] ??= import('./createSearchIndex.js').then(({ createSearchIndex }) =>
        createSearchIndex(data, visibility),
      );

      const nextIndex = await variants[visibility];

      if (active) {
        setLoaded({ sitemap, visibility, index: nextIndex });
      }
    });

    return () => {
      active = false;
    };
  }, [sitemap, visibility]);

  const defaultResults = React.useMemo(
    () => (index ? { results: index.defaultResults } : emptyResults),
    [index],
  );

  const term = query.trim();

  const [match, setMatch] = React.useState<{
    index: SearchIndex;
    term: string;
    results: SearchResults;
  }>();

  React.useEffect(() => {
    if (!index || !term) {
      return undefined;
    }

    let active = true;
    void index.search(term).then((results) => {
      if (active) {
        setMatch({ index, term, results });
      }
    });

    return () => {
      active = false;
    };
  }, [index, term]);

  const currentMatch = match?.index === index ? match : undefined;

  return {
    results: term && currentMatch ? currentMatch : defaultResults,
    defaultResults,
    isReady: Boolean(index),
    hasQuery: Boolean(term),
    isSearchPending: Boolean(term) && (!index || term !== currentMatch?.term),
    buildResultUrl,
  };
}
