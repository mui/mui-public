'use client';

import * as React from 'react';
import type { CoordinatedContentContextValue } from './types';

/**
 * Carries the data the fallback hoisted down into the full content.
 * A `CoordinatedLazy` provides it around `content` after the swap, and the content reads it
 * through {@link useCoordinatedContent}.
 */
export const CoordinatedContentContext = React.createContext<CoordinatedContentContextValue>({
  hoisted: {},
});

/**
 * Returns the data the fallback hoisted, from inside the full content.
 * It lets the content use what the fallback fetched, for example, a decompression
 * dictionary, without threading it through props.
 * It returns an empty map when rendered outside a `CoordinatedLazy`.
 */
export function useCoordinatedContent(): Record<string, unknown> {
  return React.useContext(CoordinatedContentContext).hoisted;
}
