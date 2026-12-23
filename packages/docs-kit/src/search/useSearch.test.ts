// @vitest-environment jsdom

import { renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { SearchPage } from './searchTypes.js';
import { useSearch } from './useSearch.js';

function page(title: string, slug: string, group?: string): SearchPage {
  return { title, slug, url: `/${slug}`, group, sections: [] };
}

it('groups pages by their group and finds them by slug', async ({ onTestFinished }) => {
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

it('reports a failed index and builds it again on the next mount', async ({ onTestFinished }) => {
  const failing = page('Dialog', 'dialog');
  let reads = 0;

  Object.defineProperty(failing, 'sections', {
    get() {
      reads += 1;

      if (reads === 1) {
        throw new Error('Unreadable sections');
      }

      return [];
    },
  });

  const data = [failing];
  const pages = async () => ({ default: data });

  const { result: failed, unmount: unmountFailed } = renderHook(() =>
    useSearch({ pages, query: 'dialog' }),
  );

  onTestFinished(unmountFailed);

  await waitFor(() => expect(failed.current.error).toBeInstanceOf(Error));
  expect(failed.current.isSearchPending).toBe(false);

  const { result: retried, unmount: unmountRetried } = renderHook(() =>
    useSearch({ pages, query: 'dialog' }),
  );

  onTestFinished(unmountRetried);

  await waitFor(() => expect(retried.current.isReady).toBe(true));
  expect(retried.current.error).toBeUndefined();
});
