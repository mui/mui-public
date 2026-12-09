'use client';
import type * as React from 'react';
import { usePreference } from '../usePreference/usePreference';
import { useCoordinated } from './useCoordinated';
import type { UseCoordinatedExtras, UseCoordinatedOptions } from './useCoordinated';

/**
 * Combines `usePreference()` and {@link useCoordinated} in one call.
 *
 * Cross-tab sync happens through the underlying `localStorage` and `storage` event flow that
 * `usePreference()` already provides.
 * The coordinator handles within-tab peers, so demos that share the same preference key
 * commit their visible flip together rather than cascading layout shifts.
 *
 * @param type - The preference type, identical to the one of `usePreference()`.
 * @param name - The variant or transform names, identical to the ones of `usePreference()`.
 * @param initializer - The initial value or initializer, identical to the one of
 *   `usePreference()`.
 * @param options - The coordination options.
 *   Pass `channelKey: null` to skip the coordinator entirely.
 */
export function useCoordinatedPreference<TPreload = void>(
  type: 'variant' | 'transform',
  name: string | string[],
  initializer: string | null | (() => string | null) | undefined,
  options: UseCoordinatedOptions<string | null, TPreload>,
): [
  string | null,
  React.Dispatch<React.SetStateAction<string | null>>,
  UseCoordinatedExtras<string | null>,
] {
  const underlying = usePreference(type, name, initializer ?? null);
  return useCoordinated<string | null, TPreload>(underlying, options);
}
