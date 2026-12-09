'use client';

import * as React from 'react';
import type { CoordinatedFallbackContextValue } from './types';

/**
 * Carries the upward hoist channel and the nested-suppression flag.
 * A `CoordinatedLazy` provides it to its fallback subtree while the fallback is shown.
 *
 * Its value is `undefined` outside a fallback subtree.
 * A fallback reads it through `useCoordinatedFallback()`.
 * A nested `CoordinatedLazy` detects its presence to know that it's rendered inside an outer
 * instance's fallback that's still loading.
 */
export const CoordinatedFallbackContext = React.createContext<
  CoordinatedFallbackContextValue | undefined
>(undefined);
