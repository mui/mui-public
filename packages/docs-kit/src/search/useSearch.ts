'use client';

import * as React from 'react';
import type { SearchPage, SearchResult, SearchResults } from './searchTypes.js';

interface SearchIndex {
  defaultResults: SearchResults;
  search: (query: string) => Promise<SearchResults>;
}

interface SearchOptions {
  /** Leave out until search opens to defer loading. A loaded index is kept. */
  pages?: () => Promise<{ default: SearchPage[] }>;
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

  const [failed, setFailed] = React.useState<{
    pages: SearchOptions['pages'];
    visibility: SearchOptions['visibility'];
    error: unknown;
  }>();

  const index =
    (!pages || loaded?.pages === pages) && loaded?.visibility === visibility
      ? loaded.index
      : undefined;

  const error =
    failed && failed.pages === pages && failed.visibility === visibility ? failed.error : undefined;

  React.useEffect(() => {
    if (!pages) {
      return undefined;
    }

    const loadPages = pages;
    let active = true;

    async function build() {
      const { default: data } = await loadPages();
      const variants = indexes.get(data) ?? {};
      indexes.set(data, variants);
      variants[visibility] ??= import('./createSearchIndex.js').then(({ createSearchIndex }) =>
        createSearchIndex(data, visibility),
      );

      const pending = variants[visibility];

      try {
        return await pending;
      } catch (reason) {
        if (variants[visibility] === pending) {
          delete variants[visibility];
        }

        throw reason;
      }
    }

    async function load() {
      try {
        const nextIndex = await build();

        if (active) {
          setLoaded({ pages, visibility, index: nextIndex });
        }
      } catch (reason) {
        if (active) {
          setFailed({ pages, visibility, error: reason });
        }
      }
    }

    void load();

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
    error,
    hasQuery: Boolean(term),
    isSearchPending: Boolean(term) && !error && (!index || term !== currentMatch?.term),
    buildResultUrl,
  };
}
