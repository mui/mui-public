import type * as React from 'react';
import type { CreateChunkConfig } from '../CoordinatedLazy/types';

/**
 * The options that {@link createStreamFactory} binds.
 * They extend the chunk config with an optional client provider wrapped around the chunk, for
 * example, a `ChunkProvider` that supplies client loaders, or a `PreloadProvider`.
 *
 * The caller's module should dynamically import all loader functions on the config, so they
 * can be bundled, and never called, on the client.
 * To keep a sensitive loader off the client entirely, add `import 'server-only'` to its
 * module.
 */
export interface AbstractCreateStreamOptions<
  T extends {} = {},
  P = unknown,
  O = unknown,
> extends CreateChunkConfig<T, P, O> {
  /** The client provider wrapped around the chunk, for loaders, preload deduplication, and so on. */
  ClientProvider?: React.ComponentType<{ children: React.ReactNode }>;
}

/**
 * The per-call metadata that the build-time loader injects.
 * It mirrors `CreateDemoMeta`.
 * `precompute` is the chunk's build-time data, rendered directly without a client fetch.
 */
export interface CreateStreamMeta<P = unknown, O = unknown> {
  name?: string;
  slug?: string;
  displayName?: string;
  /** Whether to skip build-time precomputation for this call. */
  skipPrecompute?: boolean;
  /** The build-time precomputed value, rendered as the chunk's data. */
  precompute?: P;
  /** The default loader options for this call. */
  loaderOptions?: O;
}
