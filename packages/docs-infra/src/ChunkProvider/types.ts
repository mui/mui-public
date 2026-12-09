import type * as React from 'react';
import type { StreamSource } from '../CoordinatedLazy/types';

/**
 * The value a `ChunkProvider` provides, which lazily resolves the client `StreamSource` for descendant chunks.
 * It's called only when a chunk needs to load, that is, when it wasn't preloaded.
 * The loader module stays out of the initial bundle and isn't imported when everything is precomputed.
 */
export interface ChunkContextValue<P = unknown, O = unknown> {
  resolveSource: () => Promise<StreamSource<P, O>>;
}

/** Props for {@link ChunkProvider}. */
export interface ChunkProviderProps<P = unknown, O = unknown> {
  children: React.ReactNode;
  /**
   * The dynamic import of the client source module, whose `default` export is the {@link StreamSource}.
   * It's imported once, lazily, on the first chunk that needs to load.
   * Descendants share the resolved promise.
   */
  source: () => Promise<{ default: StreamSource<P, O> }>;
}
