'use client';

import * as React from 'react';
import type { ChunkComponentProps, StreamSource, CreateChunkConfig } from './types';
import { useChunkContext } from '../ChunkProvider/ChunkContext';
import { requestIdle } from '../useCoordinated/scheduleTasks';

/** The result of {@link useChunk}. */
export interface UseChunkResult<P> {
  /** The chunk's data: the loaded value, or the initial or preloaded value while loading. */
  data: P | undefined;
  /** Whether the full data is still loading. */
  loading: boolean;
  /** Whether a background refresh is in flight. The current `data` stays visible meanwhile. */
  revalidating: boolean;
  /**
   * Reruns the `data`-mode loader and swaps in fresh data, keeping the current data visible
   * meanwhile (stale-while-revalidate).
   * It aborts any earlier refresh still in flight.
   * It does nothing for sources other than `data`, or when no source resolves.
   */
  refresh: () => Promise<void>;
}

/**
 * Loads a single chunk's data on the client.
 * When the data already arrived through `preloaded`, no fetch happens
 * (props-context-layering).
 * It handles the `controlled` and `preloaded` short-circuit, and a quick `initial` value shown
 * while the full `data`-mode `load` resolves.
 *
 * It returns a `refresh()` that reruns the loader with stale-while-revalidate.
 * With `config.revalidateOnIdle`, it also schedules one such refresh on the first idle period
 * after the chunk has loaded.
 *
 * The component that {@link createCoordinatedLazy} produces uses it.
 * You can also call it directly for a custom chunk renderer.
 */
export function useChunk<T extends {}, P, O>(
  config: CreateChunkConfig<T, P, O>,
  props: ChunkComponentProps<T, P, O> = {},
): UseChunkResult<P> {
  const { preloaded, controlled } = props;
  const options = (props.loaderOptions ?? config.loaderOptions) as O;
  const chunkContext = useChunkContext();

  const isLoaded =
    Boolean(controlled) || (config.isLoaded ? config.isLoaded(preloaded) : preloaded !== undefined);

  // The value shown while loading: the preloaded value if present, otherwise a
  // quick `initial` computed by a `data`-mode source.
  const initialData = React.useMemo<P | undefined>(() => {
    if (preloaded !== undefined) {
      return preloaded;
    }
    const source = config.source;
    if (source && source.mode === 'data' && source.initial) {
      return source.initial(options);
    }
    return undefined;
  }, [preloaded, config, options]);

  const [data, setData] = React.useState<P | undefined>(isLoaded ? preloaded : initialData);
  // `true` once the async `data`-mode load has resolved. Derive `loading` during
  // render so that when `isLoaded` becomes true after mount (a `preloaded` value
  // or `controlled` flag arriving later via props) `loading` flips to false on
  // the next render without an extra effect pass.
  const [loaded, setLoaded] = React.useState<boolean>(false);
  const [revalidating, setRevalidating] = React.useState<boolean>(false);

  const loading = !isLoaded && !loaded;

  React.useEffect(() => {
    if (isLoaded) {
      return undefined;
    }
    const controller = new AbortController();
    (async () => {
      try {
        // Prefer the config source; otherwise fall back to a `ChunkProvider`'s
        // lazily-imported source (props-context-layering). The provider only
        // imports the loader module here - never when the chunk is preloaded.
        let source = config.source;
        if (!source && chunkContext) {
          source = (await chunkContext.resolveSource()) as StreamSource<P, O>;
        }
        // Only a `data`-mode source loads a single chunk on the client; `urls` /
        // `stream` sources are driven by `useStream` at the list level.
        if (!source || source.mode !== 'data') {
          return;
        }
        const result = await source.load(options, controller.signal);
        if (!controller.signal.aborted) {
          setData(result);
          setLoaded(true);
        }
      } catch {
        // Aborted by a newer load, or the load failed - leave the loading
        // state in place for the consumer's fallback / a retry.
      }
    })();
    return () => controller.abort();
  }, [isLoaded, config, options, chunkContext]);

  // A `refresh()` re-runs the `data`-mode loader, keeping the current data
  // visible (stale-while-revalidate). Serialized via a ref so a newer refresh
  // aborts an older one and the latest result wins.
  const refreshControllerRef = React.useRef<AbortController | null>(null);
  const refresh = React.useCallback(async () => {
    refreshControllerRef.current?.abort();
    const controller = new AbortController();
    refreshControllerRef.current = controller;

    let source = config.source;
    if (!source && chunkContext) {
      source = (await chunkContext.resolveSource()) as StreamSource<P, O>;
    }
    if (!source || source.mode !== 'data' || controller.signal.aborted) {
      return;
    }

    setRevalidating(true);
    try {
      const result = await source.load(options, controller.signal);
      if (!controller.signal.aborted) {
        setData(result);
        setLoaded(true);
        setRevalidating(false);
      }
    } catch {
      // Aborted by a newer refresh, or the load failed - keep the current data.
      if (!controller.signal.aborted) {
        setRevalidating(false);
      }
    }
  }, [config, options, chunkContext]);

  // Opt-in stale-while-revalidate: once the chunk has loaded, revalidate in the
  // background on the first idle period. Browser-only; cancelled on unmount.
  React.useEffect(() => {
    if (!config.revalidateOnIdle || loading || typeof window === 'undefined') {
      return undefined;
    }
    return requestIdle(() => {
      refresh().catch(() => {});
    });
  }, [config.revalidateOnIdle, loading, refresh]);

  // Abort any in-flight refresh on unmount.
  React.useEffect(
    () => () => {
      refreshControllerRef.current?.abort();
    },
    [],
  );

  return { data, loading, revalidating, refresh };
}
