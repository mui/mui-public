'use client';
import type * as React from 'react';
import useLocalStorageState from '../useLocalStorageState';
import { useCoordinated } from './useCoordinated';
import type { UseCoordinatedExtras, UseCoordinatedOptions } from './useCoordinated';

/**
 * Combines `useLocalStorageState()` and coordination in one call.
 * Cross-tab sync happens through the underlying storage events.
 * The coordinator handles within-tab peers, such as sibling demos on the same page, so their
 * visible value flips land in a single layout pass.
 *
 * @param storageKey - The `localStorage` key, or `null` to disable storage and fall back to
 *   regular `useState()` semantics.
 * @param initializer - The initial value, identical to the one of `useLocalStorageState()`.
 * @param options - The coordination options.
 *   Pass `channelKey: null` to skip the coordinator entirely.
 */
export function useCoordinatedLocalStorage<TPreload = void>(
  storageKey: string | null,
  initializer: string | null | (() => string | null),
  options: UseCoordinatedOptions<string | null, TPreload>,
): [
  string | null,
  React.Dispatch<React.SetStateAction<string | null>>,
  UseCoordinatedExtras<string | null>,
] {
  const underlying = useLocalStorageState(storageKey, initializer) as [
    string | null,
    React.Dispatch<React.SetStateAction<string | null>>,
  ];
  return useCoordinated<string | null, TPreload>(underlying, options);
}
