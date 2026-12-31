'use client';

import * as React from 'react';
import type { SearchPage, SearchResult, SearchResults } from './searchTypes.js';

interface SearchIndex {
  defaultResults: SearchResults;
  search: (query: string) => Promise<SearchResults>;
}

interface SearchOptions {
  /**
   * Leave out until search opens to defer loading. A loaded index is kept.
   * An inline function must return the same data each time, as import() does.
   */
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
    visibility: SearchOptions['visibility'];
    index: SearchIndex;
  }>();

  const [failed, setFailed] = React.useState<{
    visibility: SearchOptions['visibility'];
    error: unknown;
  }>();

  const index = loaded?.visibility === visibility ? loaded.index : undefined;
  const error = pages && failed?.visibility === visibility ? failed.error : undefined;

  React.useEffect(() => {
    if (!pages) {
      return undefined;
    }

    let active = true;

    async function build(load: NonNullable<SearchOptions['pages']>) {
      const { default: data } = await load();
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

    // An inline loader changes on every render, so keep the state when nothing changed.
    async function update(load: NonNullable<SearchOptions['pages']>) {
      try {
        const nextIndex = await build(load);

        if (active) {
          setLoaded((previous) =>
            previous?.index === nextIndex ? previous : { visibility, index: nextIndex },
          );
          setFailed(undefined);
        }
      } catch (reason) {
        if (active) {
          setFailed((previous) =>
            previous?.visibility === visibility ? previous : { visibility, error: reason },
          );
        }
      }
    }

    void update(pages);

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

  if (!term && match) {
    setMatch(undefined);
  }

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
