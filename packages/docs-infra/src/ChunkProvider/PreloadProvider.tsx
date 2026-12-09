'use client';

import * as React from 'react';
import { PreloadContext } from './PreloadContext';
import type { PreloadFn } from './PreloadContext';

/**
 * Scopes a cross-instance preload cache, typically at a layout.
 * Descendants call `usePreload()` to start dynamic imports of shared helpers keyed by a stable string.
 * The first call per key runs the factory, and every other instance reuses its promise.
 * A helper that a chunk's data implies, such as a transform function, is then fetched once across the page, in parallel with the content.
 */
export function PreloadProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  // One cache per provider instance, stable across renders.
  const [cache] = React.useState(() => new Map<string, Promise<unknown>>());

  const preload = React.useCallback<PreloadFn>(
    (key, factory) => {
      const existing = cache.get(key);
      if (existing) {
        // Same key -> same factory type by contract; the consumer owns the keying.
        return existing as ReturnType<typeof factory>;
      }
      const promise = factory();
      cache.set(key, promise);
      return promise;
    },
    [cache],
  );

  return <PreloadContext.Provider value={preload}>{children}</PreloadContext.Provider>;
}
