'use client';

import * as React from 'react';

/**
 * A function that memoizes a preload by key.
 * The first call with a given `key` runs `factory` and caches its promise.
 * Later calls with the same key return that promise.
 * Instances that need the same helper share one dynamic `import()`, and one round of any work the factory does, instead of each starting their own.
 */
export type PreloadFn = <T>(key: string, factory: () => Promise<T>) => Promise<T>;

/**
 * Provides the cross-instance `PreloadFn`.
 * The value is `undefined` outside a `PreloadProvider`.
 * `usePreload()` then falls back to calling the factory directly.
 * The browser's module cache still deduplicates identical `import()` calls.
 */
export const PreloadContext = React.createContext<PreloadFn | undefined>(undefined);
