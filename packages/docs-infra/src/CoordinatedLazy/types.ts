import type * as React from 'react';
import type { SettleGate } from '../useCoordinated/createSettleGate';

/**
 * The value a {@link CoordinatedLazy} provides to its fallback subtree while the fallback is
 * shown.
 * It carries the upward hoist channel and the nested-suppression flag.
 * It generalizes `CodeHighlighterFallbackContext`
 * (`{ extraVariants, setFallbackHasts, onHookCalled }`).
 */
export interface CoordinatedFallbackContextValue {
  /**
   * Hoists a keyed value up to the swap.
   * The value can then be folded into the consumer's `ready` decision and handed down to the
   * full content through {@link CoordinatedContentContextValue}.
   * It generalizes `setFallbackHasts`.
   */
  hoist?: (key: string, value: unknown) => void;
  /**
   * Signals that the fallback's hoist hook ran.
   * The generic swap force-mounts the fallback on its own, so it's optional.
   * Consumers, for example, `CodeHighlighter`, use it to validate that the loading component
   * wired its hoist hook.
   * It generalizes `onHookCalled`.
   */
  onReady?: () => void;
  /**
   * Whether this instance is nested inside an outer `CoordinatedLazy` that still shows its own
   * fallback.
   * While it's set, the inner instance stays in fallback, collapsing a
   * fallback–content–fallback–content flicker into one transition.
   * It generalizes `isNestedInsideOuterFallback`.
   */
  isNested?: boolean;
  /** The arbitrary data the parent passes to the fallback. It generalizes `extraVariants`. */
  data?: Record<string, unknown>;
}

/**
 * The data the fallback hoisted, handed down to the full content so it can use what the
 * fallback fetched, for example, a DEFLATE dictionary.
 * Read it with {@link useCoordinatedContent}.
 */
export interface CoordinatedContentContextValue {
  hoisted: Record<string, unknown>;
  /**
   * Reports that the content has loaded, that is, its dynamic import resolved.
   * The swap can then register readiness with the settle gate.
   * `LazyContent` uses it.
   */
  reportReady?: () => void;
  /**
   * The loading fallback to show *while dynamically imported content loads*.
   * After the swap reveals the content, a `LazyContent` shows it as its own Suspense fallback
   * during the `import()`.
   * The same placeholder the swap showed keeps covering the load, with no empty flash.
   * It generalizes handing the `ContentLoading` to the lazy content.
   */
  fallback?: React.ReactNode;
}

/** The result of {@link useCoordinatedFallback}. */
export interface UseCoordinatedFallbackResult {
  /** The data the parent passes to the fallback, through {@link CoordinatedFallbackContextValue.data}. */
  data?: Record<string, unknown>;
  /** Whether this fallback's `CoordinatedLazy` is nested inside an outer one that's still loading. */
  isNested: boolean;
}

/** The options of {@link useCoordinatedSwap}. */
export interface UseCoordinatedSwapOptions {
  /** Whether the content's data is ready to display. */
  ready: boolean;
  /** Whether to hold the swap while real async work is still in flight, even when `ready`. */
  defer?: boolean;
  /**
   * Whether to hold the settle gate open *without* showing the fallback again.
   * The content stays rendered while the page-wide coordination waits.
   * Unlike `defer`, which holds the rendered fallback, it only affects gate registration.
   * Use it for content that has swapped in but is still finishing deferred work it gates
   * internally, for example, the code highlighter rendering plain text, then highlighting in
   * place.
   */
  holdGate?: boolean;
  /** Whether a fallback element exists to show. */
  hasFallback: boolean;
  /** Whether to skip the fallback entirely. */
  skipFallback?: boolean;
  /** Whether to also hold the swap until the fallback hoists at least once. */
  requireHoist?: boolean;
  /**
   * Whether to hold the swap until the content reports it has loaded.
   * The consumer mounts the content, for example, a `LazyContent`, while the fallback is
   * shown, so it can load in the background.
   * The content returns `null` until it's ready, then calls the content context's
   * `reportReady`.
   * A code-split content component then loads behind the placeholder, and reveals only once
   * its chunk has arrived.
   */
  awaitContent?: boolean;
  /**
   * The settle gate to register this swap with.
   * When it's omitted, the ambient gate from a surrounding coordinator, for example, the
   * `useStream()` controller through {@link CoordinatedGateContext}, is used instead.
   * The page-global gate is always registered on top of either, so a page-wide coordinated
   * commit waits for the swap regardless.
   */
  gate?: SettleGate;
  /** The arbitrary data the parent passes to the fallback, exposed through the fallback context. */
  data?: Record<string, unknown>;
  /**
   * Called with the hoisted map as soon as the fallback hoists data.
   * It lets the consumer start dynamic `import()` calls of the heavy helpers the data shows it
   * needs.
   * They then load in parallel with the full content, instead of after the content mounts, in
   * a serial round trip.
   * It should be idempotent, because the module cache deduplicates only within a graph.
   * Cross-instance deduplication is the layout provider's job.
   */
  preload?: (hoisted: Record<string, unknown>) => void;
}

/** The result of {@link useCoordinatedSwap}. */
export interface UseCoordinatedSwapResult {
  /** Whether the fallback branch mounts in this render. */
  showFallback: boolean;
  /** The context value to provide to the fallback subtree. */
  fallbackContext: CoordinatedFallbackContextValue;
  /** The keyed data hoisted up from the fallback so far. */
  hoisted: Record<string, unknown>;
  /** Whether the fallback is shown. */
  loading: boolean;
  /** Whether the content has reported it loaded, in `awaitContent` mode. */
  contentReady: boolean;
  /** Reports that the content loaded. It's passed to the content through the content context. */
  reportContentReady: () => void;
  /**
   * Hoists a keyed value up to the swap directly, through the same channel the fallback's
   * `useCoordinatedFallback()` uses.
   * It lets the consumer populate the hoisted map from outside the fallback subtree, for
   * example, a client-loaded data path that has no fallback mounted but still needs to feed the
   * hoisted dictionary.
   */
  hoist: (key: string, value: unknown) => void;
}

/** The props of {@link CoordinatedLazy}. */
export interface CoordinatedLazyProps {
  /** The full content, shown after the swap. It's prerendered on the server. */
  content: React.ReactNode;
  /** The loading placeholder. It's force-mounted once, so its hoist hook runs. */
  fallback?: React.ReactNode;
  /** Whether the content's data is ready to display. */
  ready: boolean;
  /** Whether to hold the swap while real async work is in flight, even when `ready`. */
  defer?: boolean;
  /**
   * Whether to hold the settle gate open without showing the fallback again, so the content
   * stays rendered.
   * See {@link UseCoordinatedSwapOptions.holdGate}.
   */
  holdGate?: boolean;
  /** Whether to skip the fallback entirely. */
  skipFallback?: boolean;
  /** Whether to hold the swap until the fallback hoists at least once. */
  requireHoist?: boolean;
  /**
   * Whether to hold the swap until the content reports it has loaded.
   * The content mounts behind the fallback, so code-split content, for example, `LazyContent`,
   * can load in the background and reveal only once its chunk has arrived.
   * See {@link UseCoordinatedSwapOptions.awaitContent}.
   */
  awaitContent?: boolean;
  /**
   * The settle gate to register this swap with.
   * When it's omitted, the ambient gate from a surrounding coordinator, for example, the
   * `useStream()` controller through {@link CoordinatedGateContext}, is used instead.
   * The page-global gate is always registered on top of either, so a page-wide coordinated
   * commit waits for the swap regardless.
   */
  gate?: SettleGate;
  /** The arbitrary data the parent passes to the fallback subtree. */
  data?: Record<string, unknown>;
  /**
   * The speculative preload hook, called with the hoisted data.
   * It lets the consumer start dynamic imports of helpers in parallel with loading the full
   * content.
   * See {@link UseCoordinatedSwapOptions.preload}.
   */
  preload?: (hoisted: Record<string, unknown>) => void;
}

// ---------------------------------------------------------------------------
// Self-loading coordinated-lazy (`createCoordinatedLazy`) + its building blocks.
// A "chunk" here is one unit of loaded data; `useStream` streams a list of them.
// ---------------------------------------------------------------------------

/**
 * A dynamic import of a component, in the standard `() => import('./X')` shape.
 * The imported module's `default` export is the component.
 * You can author the component as a server or client component.
 * On the client, it's rendered only when the consumer routed to the client path.
 * A server-only component should resolve, through a conditional export, to a client stub that
 * throws if rendered.
 * Importing it is then harmless, and only execution is guarded.
 */
export type LazyComponentImport<T> = () => Promise<{ default: React.ComponentType<T> }>;

/**
 * The props the full chunk content receives.
 * It mirrors `ContentProps<T>`: your generic props `T` are merged in, plus the resolved `data`
 * of type `P` and a `loading` flag, which is `false` once the full data is in.
 */
export type ChunkContentProps<T extends {} = {}, P = unknown> = {
  data?: P;
  loading: boolean;
  /**
   * Reruns the chunk's `data`-mode loader and swaps in fresh data, keeping the current data
   * visible meanwhile (stale-while-revalidate).
   * It's client-only, and does nothing for sources other than `data`.
   * The framework's client renderer provides it.
   */
  refresh?: () => Promise<void>;
  /** Whether a background refresh is in flight. The current data stays meanwhile. */
  revalidating?: boolean;
} & T;

/**
 * The props the loading placeholder receives.
 * It mirrors `ContentLoadingProps<T>`: `loading` is always `true`, and `data` carries
 * whatever initial or preloaded value of type `P` is available.
 */
export type ChunkLoadingProps<T extends {} = {}, P = unknown> = {
  data?: P;
  loading: true;
} & T;

/** A function that returns whether the preloaded value is enough to render the full content. */
export type IsLoaded<P = unknown> = (preloaded: P | undefined) => boolean;
/** A function that returns whether the preloaded value is enough to render the initial state. */
export type IsInitial<P = unknown> = (preloaded: P | undefined) => boolean;

/**
 * The result of a `urls`-mode loader: the chunk URLs to load individually, rather than the
 * data itself.
 * `lastChunk` marks the final URL, for last-chunk completion when the total isn't known up
 * front.
 */
export interface StreamUrlsResult {
  chunks: URL[];
  lastChunk?: boolean;
}

/**
 * Where a chunk's data comes from.
 * It's a **discriminated union** on `mode`, so each strategy is strongly typed, with no
 * overloads or runtime return-type sniffing:
 *
 * - `'data'`: loads the chunk's data directly, optionally with a quick `initial` value first.
 * - `'urls'`: splits into per-chunk URLs (`loadUrls`), then loads each URL's data
 *   (`loadChunk`). It supports an initial pass.
 * - `'stream'`: pushes chunks into the passed array over time and calls `yield` after each,
 *   for progressive reveal. The generator's return is the last-chunk signal.
 */
export type StreamSource<P = unknown, O = unknown> =
  | {
      mode: 'data';
      /** Loads the chunk's full data. */
      load: (options: O, signal: AbortSignal) => Promise<P>;
      /** Returns a quick initial value, rendered before the full load resolves. */
      initial?: (options: O) => P;
    }
  | {
      mode: 'urls';
      /** Resolves the per-chunk URLs, not the data, for the full content. */
      loadUrls: (options: O, signal: AbortSignal) => Promise<StreamUrlsResult>;
      /** Loads one chunk's data from its URL. */
      loadChunk: (url: URL, options: O, signal: AbortSignal) => Promise<P>;
      /** Returns the initial URL set, for a quick first paint. */
      initialUrls?: (options: O) => StreamUrlsResult;
      /** Loads the initial data of a single chunk URL. */
      initialChunk?: (url: URL, options: O) => P;
    }
  | {
      mode: 'stream';
      /**
       * Pushes chunks into `chunks` and calls `yield` after each.
       * Returning ends the stream, for last-chunk completion.
       * It runs on the client, with incremental `setState` calls, and as the isomorphic driver
       * that the server awaits.
       */
      stream: (chunks: P[], options: O, signal: AbortSignal) => AsyncGenerator<void, void, void>;
    };

/** The swap timing forwarded to the underlying `CoordinatedLazy`. */
export interface ChunkSwapConfig {
  defer?: boolean;
  requireHoist?: boolean;
  channelKey?: string | null;
}

/** The configuration of {@link createCoordinatedLazy}. */
export interface CreateChunkConfig<T extends {} = {}, P = unknown, O = unknown> {
  /** The full content component. */
  ChunkContent: React.ComponentType<ChunkContentProps<T, P>>;
  /** The loading placeholder. By default, it's a component that renders `null`. */
  ChunkLoading?: React.ComponentType<ChunkLoadingProps<T, P>>;
  /** Returns whether the preloaded value suffices for the full content. */
  isLoaded?: IsLoaded<P>;
  /** Returns whether the preloaded value suffices for the initial state. */
  isInitial?: IsInitial<P>;
  /**
   * The data source, discriminated by `mode`.
   * Its loader functions run **on the server only**.
   * `ChunkServerLoader` executes a `data`-mode source, with `source.load` for the full content
   * and `source.initial` for a quick streamed paint, and never serializes it into a Client
   * Component.
   * To load on the *client*, supply the source through a {@link ChunkProvider}, which lazily
   * imports it, rather than this field.
   * Calling `useChunk()` with a `source` directly inside your own client component is still
   * fine, because no server-client boundary is crossed there.
   */
  source?: StreamSource<P, O>;
  /**
   * The server component rendered, under Suspense, to produce the full content.
   * It's always dynamically imported, and only when the render decision routes to it, so it
   * never reaches the client bundle.
   */
  Loader?: LazyComponentImport<ChunkContentProps<T, P>>;
  /** The server component rendered, under Suspense, to produce the initial state. */
  InitialLoader?: LazyComponentImport<ChunkContentProps<T, P>>;
  /** The swap timing forwarded to `CoordinatedLazy`. */
  swap?: ChunkSwapConfig;
  /** The default options passed to the source loaders. */
  loaderOptions?: O;
  /**
   * Whether the `ChunkContent` component performs its own client-side loading and
   * fallback-to-content swap.
   * When it's set, the client-driven render modes render `ChunkContent` directly, with
   * `loading: true`, instead of wrapping it in the framework's {@link useChunk} and swap
   * (`CoordinatedLazyClient`).
   * Self-managing content, for example, content already built on `useCoordinatedSwap()`, then
   * isn't swapped twice.
   * The server, `content`, and `content-initial` modes are unaffected.
   */
  contentManagesSwap?: boolean;
  /**
   * Whether to opt into stale-while-revalidate.
   * Once the chunk has loaded, the loader reruns once on the first idle period, through
   * `requestIdleCallback()`, to refresh potentially stale data in the background.
   * It's client-only.
   * The chunk keeps showing its current data while the refresh is in flight.
   */
  revalidateOnIdle?: boolean;
}

/**
 * The chunk config without the server-only loader functions (`source`, `Loader`, and
 * `InitialLoader`).
 * It's what the `'use client'` {@link CoordinatedLazyClient} accepts.
 * `createCoordinatedLazy()` strips those fields before constructing the client element, so
 * the type system guarantees that no loader function is serialized across the server-client
 * boundary.
 * A client-loaded chunk gets its source from a {@link ChunkProvider} in context, not from
 * this config.
 */
export type ClientChunkConfig<T extends {} = {}, P = unknown, O = unknown> = Omit<
  CreateChunkConfig<T, P, O>,
  'source' | 'Loader' | 'InitialLoader'
>;

/** The branch of the render decision that applies for a chunk. */
export type ChunkRenderMode =
  | 'content' // isLoaded (or controlled): render ChunkContent (loading false)
  | 'content-initial' // isInitial (initial already in hand), no full loader: render ChunkContent (loading), the content owns the swap
  | 'server-initial' // no initial in hand + a server initial (InitialLoader or data-source initial): render the quick initial on the server
  | 'server-loader' // a server full loader (Loader or data-source load): render the full content on the server
  | 'attempt-initial-client'; // no server provider: render initial data; the client loads it (via a ChunkProvider source)

/** The already evaluated inputs of `resolveChunkRender()`, decoupled from the config shape. */
export interface ChunkRenderInputs {
  /** The evaluated `isLoaded(preloaded)`, or the controlled override. */
  isLoaded: boolean;
  /** The evaluated `isInitial(preloaded)`. */
  isInitial: boolean;
  /** Whether a server initial is configured: an `InitialLoader`, or a `data`-mode `source.initial`. */
  hasServerInitial: boolean;
  /** Whether a server full loader is configured: a `Loader`, or a `data`-mode `source.load`. */
  hasServerLoader: boolean;
}

/** The result of `resolveChunkRender()`. */
export interface ChunkRenderDecision {
  mode: ChunkRenderMode;
  loading: boolean;
}

/** The props of the component that {@link createCoordinatedLazy} returns. */
export interface ChunkComponentProps<T extends {} = {}, P = unknown, O = unknown> {
  /** The build-time, precomputed value of this chunk. */
  preloaded?: P;
  /** Whether the value is authoritative, or controlled. The content then renders directly, never the loaders. */
  controlled?: boolean;
  /**
   * Whether to force client-side rendering.
   * The server `Loader` and `InitialLoader` are ignored for this render, so the decision
   * routes to a content or client branch instead.
   * It lets a consumer that *configures* server loaders statically opt out of them per render,
   * for example, when no server loading functions are available, or the caller wants the
   * client to drive.
   * It has no effect once `isLoaded` or `controlled` already render the content.
   */
  forceClient?: boolean;
  /**
   * The per-render override of the `isInitial` decision input, that is, whether the initial
   * paint is already in hand.
   * It mirrors how `controlled` overrides `isLoaded`.
   * Use it when the initial readiness depends on per-render context that a pure
   * `config.isInitial(preloaded)` predicate can't express: compute it in your own router and
   * pass the result.
   * It takes precedence over `config.isInitial`.
   */
  isInitial?: boolean;
  /**
   * Whether to block the server render on the loader instead of streaming a fallback, in the
   * server render modes (`server-loader` and `server-initial`).
   * The server loader then renders *without* a Suspense boundary, so its content lands in the
   * initial HTML, for example, for no-JS or crawler SSR.
   * By default, the loader streams under Suspense, showing `ChunkLoading` until it resolves.
   */
  awaitServerLoad?: boolean;
  /**
   * Whether to skip the initial-loader stage.
   * The `InitialLoader` and the source's `initial` are ignored for this render, so a chunk
   * that hasn't loaded yet loads the full content directly, rather than fetching a quick
   * initial first.
   * Use it when you have no loading UI to show an initial paint in, so a two-stage load would
   * be wasted.
   */
  skipInitialLoad?: boolean;
  /** The per-render loader options, merged over the config's `loaderOptions`. */
  loaderOptions?: O;
  /** Your generic props, forwarded to `ChunkContent` and `ChunkLoading`. */
  userProps?: T;
  /** The settle gate to register with. By default, it's the surrounding controller's or the page's. */
  gate?: SettleGate;
}

/** The props of `LazyContent` and `LazyContentServer`. */
export interface LazyContentProps<T extends {} = {}> {
  /** The dynamic import of the component to render. */
  content: LazyComponentImport<T>;
  /** The props forwarded to the imported component. */
  props?: T;
  /** The placeholder shown while the module loads. By default, it's `null`. */
  fallback?: React.ReactNode;
  /**
   * The additional settle gate to report readiness to, once the component has loaded and
   * mounted, for example, a `useStream()` controller gate.
   * The page-global gate is always registered too.
   * It applies to the client path only, because the server path streams through Suspense and
   * has no client gate to report to.
   */
  gate?: SettleGate;
}
