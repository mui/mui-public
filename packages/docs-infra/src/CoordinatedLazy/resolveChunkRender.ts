import type { ChunkRenderDecision, ChunkRenderInputs } from './types';

/**
 * Returns which branch to render for a chunk, as a pure render decision.
 * It takes already evaluated inputs, so it's decoupled from the config shape and the
 * signatures of the `isLoaded` and `isInitial` predicates.
 *
 * The key distinction is between *having* a paint and *fetching* one:
 *
 * - `isLoaded`: the full content is in hand, so it renders it, not loading.
 * - `isInitial`: the **initial paint is already in hand**, but not the full content.
 *   The initial is the fallback, so another one is never fetched.
 *   The full content loads behind it, through a server loader: `Loader` or a data
 *   `source.load`.
 *   When there's none, the content renders directly and owns the client swap
 *   (`content-initial`).
 * - otherwise, with no paint in hand at all: it renders a quick initial first on the server,
 *   through the server `InitialLoader` or a data `source.initial`.
 *   Failing that, it loads the full content on the server.
 *   Failing that, it lets the client attempt it, loading through a `ChunkProvider`.
 *
 * The loader functions on the config (`source`, `Loader`, and `InitialLoader`) all run on the
 * *server*, because `buildChunkRenderInputs()` folds a `data`-mode `source` into the server
 * flags.
 * A source then never produces a client mode.
 * `attempt-initial-client` is reached only when no server provider applies, and it loads from
 * a `ChunkProvider` source on the client.
 * `isLoaded` wins over everything, and a quick initial wins over the full load, so your users
 * see something fast.
 */
export function resolveChunkRender(inputs: ChunkRenderInputs): ChunkRenderDecision {
  const { isLoaded, isInitial, hasServerInitial, hasServerLoader } = inputs;

  if (isLoaded) {
    return { mode: 'content', loading: false };
  }

  // The initial paint is already in hand: it is the fallback. Load the full
  // content behind it on the server, or render the content (loading) and let it
  // own the swap.
  if (isInitial) {
    if (hasServerLoader) {
      return { mode: 'server-loader', loading: true };
    }
    return { mode: 'content-initial', loading: true };
  }

  // Nothing in hand: render a quick initial on the server if we can, else load
  // the full on the server, else let the client attempt it.
  if (hasServerInitial) {
    return { mode: 'server-initial', loading: true };
  }
  if (hasServerLoader) {
    return { mode: 'server-loader', loading: true };
  }
  return { mode: 'attempt-initial-client', loading: true };
}
