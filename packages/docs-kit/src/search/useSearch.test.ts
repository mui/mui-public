// @vitest-environment jsdom

import { renderHook, waitFor } from '@testing-library/react';
import { expect, it, onTestFinished } from 'vitest';
import type { SearchPage } from './searchTypes.js';
import { useSearch } from './useSearch.js';

function page(title: string, slug: string, group?: string): SearchPage {
  return { title, slug, url: `/${slug}`, group, sections: [] };
}

it('groups pages by their group and finds them by slug', async () => {
  const data = [
    page('Alert Dialog', 'alert-dialog', 'Components'),
    page('Quick start', 'quick-start', 'Overview'),
    page('Dialog', 'dialog', 'Components'),
    page('Changelog', 'changelog'),
  ];

  const pages = async () => ({ default: data });
  const { result, unmount } = renderHook(() => useSearch({ pages, query: 'alert-dialog' }));
  onTestFinished(unmount);

  await waitFor(() => expect(result.current.isSearchPending).toBe(false));

  expect(
    result.current.defaultResults.results.map(({ group, items }) => [
      group,
      items.map((item) => item.url),
    ]),
  ).toEqual([
    ['Components', ['/alert-dialog', '/dialog']],
    ['Overview', ['/quick-start']],
    ['Pages', ['/changelog']],
  ]);
  expect(result.current.results.results[0].items[0].url).toBe('/alert-dialog');
});

it.each([
  {
    name: 'finds the sections and parts of a hyphenated page slug',
    query: 'alert-dialog',
    urls: ['/alert-dialog', '/alert-dialog#usage', '/alert-dialog#root', '/alert-dialog#popup'],
  },
  {
    name: 'keeps page order for parts that match equally',
    query: 'data-open',
    urls: ['/alert-dialog#root', '/alert-dialog#popup', '/menu#item'],
  },
  {
    name: 'ranks exact titles first, then titles that start with the query',
    query: 'styling',
    urls: ['/styling', '/styling-guide', '/basic-styling'],
  },
])('$name', async ({ query, urls }) => {
  const part = (url: string, ...attributes: string[]) => ({
    title: url.split('#')[1],
    url,
    dataAttributes: Object.fromEntries(attributes.map((attribute) => [attribute, ''])),
  });

  const data: SearchPage[] = [
    {
      ...page('Alert Dialog', 'alert-dialog'),
      sections: [{ title: 'Usage', url: '/alert-dialog#usage', children: [] }],
      parts: [
        part('/alert-dialog#root', 'data-open', 'data-side', 'data-align'),
        part('/alert-dialog#popup', 'data-open', 'data-nested'),
      ],
    },
    { ...page('Menu', 'menu'), parts: [part('/menu#item', 'data-open')] },
    page('Basic styling', 'basic-styling'),
    page('Styling guide', 'styling-guide'),
    page('Styling', 'styling'),
  ];

  const pages = async () => ({ default: data });
  const { result, unmount } = renderHook(() => useSearch({ pages, query }));
  onTestFinished(unmount);

  await waitFor(() => expect(result.current.isSearchPending).toBe(false));

  expect(
    result.current.results.results.flatMap(({ items }) => items.map((item) => item.url)),
  ).toEqual(urls);
});

it('reports a failed index and builds it again on the next mount', async () => {
  let broken = true;

  const data = [
    {
      ...page('Dialog', 'dialog'),
      get sections() {
        if (broken) {
          throw new Error('Unreadable sections');
        }

        return [];
      },
    },
  ];

  const pages = async () => ({ default: data });

  const { result: failed, unmount: unmountFailed } = renderHook(() =>
    useSearch({ pages, query: 'dialog' }),
  );

  onTestFinished(unmountFailed);

  await waitFor(() => expect(failed.current.error).toBeInstanceOf(Error));
  expect(failed.current.isSearchPending).toBe(false);

  broken = false;

  const { result: retried, unmount: unmountRetried } = renderHook(() =>
    useSearch({ pages, query: 'dialog' }),
  );

  onTestFinished(unmountRetried);

  await waitFor(() => expect(retried.current.isReady).toBe(true));
  expect(retried.current.error).toBeUndefined();
});

it('loads the index once pages are passed and keeps it when they are not', async () => {
  let loads = 0;

  const pages = async () => {
    loads += 1;

    return { default: [page('Dialog', 'dialog')] };
  };

  const { result, rerender, unmount } = renderHook(
    ({ search }) => useSearch({ pages: search === 'open' ? pages : undefined, query: '' }),
    { initialProps: { search: 'closed' } },
  );

  onTestFinished(unmount);

  expect([loads, result.current.isReady]).toEqual([0, false]);

  rerender({ search: 'open' });
  await waitFor(() => expect(result.current.isReady).toBe(true));

  rerender({ search: 'closed' });
  expect(result.current.isReady).toBe(true);
  expect(result.current.defaultResults.results).toHaveLength(1);

  rerender({ search: 'open' });
  expect(result.current.isReady).toBe(true);
});
