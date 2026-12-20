'use client';

import * as React from 'react';
import type { SearchPage } from './searchTypes.js';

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
  pages: () => Promise<{ default: SearchPage[] }>;
  query: string;
  visibility?: 'public' | 'all';
}

const emptyResults = { results: [] as SearchResults };

const indexes = new WeakMap<
  SearchPage[],
  Partial<Record<NonNullable<SearchOptions['visibility']>, Promise<SearchIndex>>>
>();

function buildResultUrl(result: SearchResult) {
  return result.url;
}

export function useSearch({ pages, query, visibility = 'public' }: SearchOptions) {
  const [loaded, setLoaded] = React.useState<{
    pages: SearchOptions['pages'];
    visibility: SearchOptions['visibility'];
    index: SearchIndex;
  }>();

  const index =
    loaded?.pages === pages && loaded.visibility === visibility ? loaded.index : undefined;

  React.useEffect(() => {
    let active = true;
    void pages().then(async ({ default: data }) => {
      const variants = indexes.get(data) ?? {};
      indexes.set(data, variants);
      variants[visibility] ??= import('./createSearchIndex.js').then(({ createSearchIndex }) =>
        createSearchIndex(data, visibility),
      );

      const nextIndex = await variants[visibility];

      if (active) {
        setLoaded({ pages, visibility, index: nextIndex });
      }
    });

    return () => {
      active = false;
    };
  }, [pages, visibility]);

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
