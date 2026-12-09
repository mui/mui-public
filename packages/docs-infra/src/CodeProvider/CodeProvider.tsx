'use client';

import * as React from 'react';
import { CodeContext } from './CodeContext';
import type {
  LoadCodeMeta,
  LoadSource,
  LoadVariantMeta,
  SourceEnhancers,
} from '../CodeHighlighter/types';
import type {
  ComputeHastDeltasLoader,
  LoadFallbackCodeLoader,
  LoadVariantLoader,
  TransformEngineLoader,
} from './CodeContext';
import { useCodeProviderValue } from './useCodeProviderValue';
import type { CodeProviderHeavyAccessors } from './useCodeProviderValue';
// Heavy functions: statically imported (eager). They ship in this provider's
// chunk so its accessors resolve instantly with no fetch. Use `CodeProviderLazy`
// to keep them out of the initial bundle instead. (The default emphasis enhancer
// is eager in both providers - see useCodeProviderValue.)
import { createParseSource } from '../pipeline/parseSource/parseSource';
import { loadCodeFallback } from '../pipeline/loadIsomorphicCodeVariant/loadCodeFallback';
import { loadIsomorphicCodeVariant } from '../pipeline/loadIsomorphicCodeVariant/loadIsomorphicCodeVariant';
import { computeHastDeltas } from '../pipeline/loadIsomorphicCodeVariant/computeHastDeltas';
import { defaultCodeEditorLoader } from '../useCode/codeEditorCache';
import { createTransformedFiles } from '../useCode/TransformEngine';
// Eager: the emphasis enhancer is bundled so the synchronous editing
// re-enhancement path has it with no fetch (zero-latency invariant).
import { enhanceCodeEmphasis } from '../pipeline/enhanceCodeEmphasis';

// Eager: the Starry Night engine is bundled, so the parser is created synchronously.
const createSourceParserEager = () => createParseSource();

// Eager accessors: the function is already bundled, so the accessor resolves
// instantly. Module-level so the references are stable across renders.
const loadCodeFallbackLoaderEager: LoadFallbackCodeLoader = () => Promise.resolve(loadCodeFallback);
const loadVariantLoaderEager: LoadVariantLoader = () => Promise.resolve(loadIsomorphicCodeVariant);
const computeHastDeltasLoaderEager: ComputeHastDeltasLoader = () =>
  Promise.resolve(computeHastDeltas);
const transformEngineLoaderEager: TransformEngineLoader = () =>
  Promise.resolve(createTransformedFiles);

/**
 * Provides client-side functions for fetching source code and highlighting it.
 * Use it to render code blocks or demos based on client-side state or dynamic content
 * loading.
 *
 * The heavy functions are bundled eagerly, so they resolve instantly with no fetch.
 * It fits best when a layout always renders code.
 * To keep them out of the initial bundle, loaded on demand and deduplicated across the page,
 * use `CodeProviderLazy` instead.
 */
export function CodeProvider({
  children,
  loadCodeMeta,
  loadVariantMeta,
  loadSource,
  sourceEnhancers,
}: {
  /** The child components that have access to the code handling context. */
  children: React.ReactNode;
  /** Loads code metadata from a URL. */
  loadCodeMeta?: LoadCodeMeta;
  /** Loads the metadata of a specific variant. */
  loadVariantMeta?: LoadVariantMeta;
  /** Loads raw source code and its dependencies. */
  loadSource?: LoadSource;
  sourceEnhancers?: SourceEnhancers;
}) {
  const heavy = React.useMemo<CodeProviderHeavyAccessors>(
    () => ({
      loadCodeFallbackLoader: loadCodeFallbackLoaderEager,
      loadIsomorphicCodeVariantLoader: loadVariantLoaderEager,
      computeHastDeltasLoader: computeHastDeltasLoaderEager,
      codeEditorLoader: defaultCodeEditorLoader,
      transformEngineLoader: transformEngineLoaderEager,
      defaultSourceEnhancers: [enhanceCodeEmphasis],
    }),
    [],
  );

  const context = useCodeProviderValue(
    { loadCodeMeta, loadVariantMeta, loadSource, sourceEnhancers },
    heavy,
    createSourceParserEager,
  );

  return <CodeContext.Provider value={context}>{children}</CodeContext.Provider>;
}
