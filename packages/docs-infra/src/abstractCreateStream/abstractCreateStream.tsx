import * as React from 'react';
import { createCoordinatedLazy } from '../CoordinatedLazy/createCoordinatedLazy';
import type { AbstractCreateStreamOptions, CreateStreamMeta } from './types';

/**
 * Returns a component that renders a chunked object, as a factory factory that mirrors
 * `abstractCreateDemo()`.
 * It binds the chunk config, and injects the build-time `precompute` from `meta` as the
 * chunk's preloaded data.
 * A precomputed chunk then renders directly, and one that isn't precomputed falls back to the
 * config's loaders.
 *
 * The `url` is the call-site identity, from `import.meta.url`, that the build-time loader
 * uses to inject `precompute`.
 * It isn't needed at runtime.
 */
export function abstractCreateStream<T extends {}, P = unknown, O = unknown>(
  options: AbstractCreateStreamOptions<T, P, O>,
  url: string,
  meta?: CreateStreamMeta<P, O>,
): React.ComponentType<T> {
  const { ClientProvider, ...config } = options;
  const Chunk = createCoordinatedLazy<T, P, O>(config);
  const preloaded = meta?.precompute;
  const loaderOptions = meta?.loaderOptions;

  function StreamObject(userProps: T): React.ReactElement {
    const chunk = (
      <Chunk preloaded={preloaded} loaderOptions={loaderOptions} userProps={userProps} />
    );
    if (ClientProvider) {
      return <ClientProvider>{chunk}</ClientProvider>;
    }
    return chunk;
  }
  StreamObject.displayName = 'StreamObject';
  return StreamObject;
}

/**
 * Binds chunk options once and returns a `createStream(url, meta?)` entry point.
 * It mirrors how `createDemoFactory()` returns `createDemo()`.
 */
export function createStreamFactory<T extends {}, P = unknown, O = unknown>(
  options: AbstractCreateStreamOptions<T, P, O>,
) {
  return (url: string, meta?: CreateStreamMeta<P, O>): React.ComponentType<T> =>
    abstractCreateStream(options, url, meta);
}
