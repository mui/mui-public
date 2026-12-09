'use client';

import * as React from 'react';
import type { UseCoordinatedFallbackResult } from './types';
import { CoordinatedFallbackContext } from './CoordinatedFallbackContext';

/**
 * Returns the `data` the parent passes to a fallback, and whether this fallback's
 * `CoordinatedLazy` is nested inside an outer one that's still loading.
 * Call it from a fallback (loading) component to signal that it mounted, and optionally to
 * hoist data the full content needs.
 * It generalizes `useCodeFallback()`.
 *
 * Pass a memoized `hoistData` map.
 * Each entry is hoisted up to the swap, where it's folded into the consumer's `ready`
 * decision and handed down to the full content through `useCoordinatedContent()`.
 */
export function useCoordinatedFallback(
  hoistData?: Record<string, unknown>,
): UseCoordinatedFallbackResult {
  const ctx = React.useContext(CoordinatedFallbackContext);
  const { hoist, onReady } = ctx ?? {};

  // Signal the swap that the fallback's hook ran. Child effects fire before
  // parent effects, so this lands before the swap's validation (if any) runs.
  React.useEffect(() => {
    onReady?.();
  }, [onReady]);

  React.useEffect(() => {
    if (!hoist || !hoistData) {
      return;
    }
    for (const [key, value] of Object.entries(hoistData)) {
      hoist(key, value);
    }
  }, [hoist, hoistData]);

  return { data: ctx?.data, isNested: ctx?.isNested ?? false };
}
