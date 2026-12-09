'use client';

import * as React from 'react';
import useLocalStorageState from '../useLocalStorageState';
import { usePreferences } from './PreferencesProvider';

const variantPrefPrefix = '_docs_variant_pref';
const transformPref = '_docs_transform_pref';

/**
 * Manages the preference of a code demo variant or transformation.
 * It builds on `useLocalStorageState()`, with storage key generation, prefix support, and
 * automatic optimization when there's a single option.
 *
 * @param type - The type of preference, which affects the storage key prefix.
 * @param name - The variant or transform names.
 *   Arrays are sorted and joined to form the storage key.
 *   Single-element arrays disable persistence, because there's no choice to remember.
 * @param initializer - The initial value, or a function that returns it.
 * @returns A `[preference, setPreference]` tuple for reading and updating the preference.
 */
export function usePreference(
  type: 'variant' | 'transform',
  name: string | string[],
  initializer: string | null | (() => string | null) = null,
) {
  const key = React.useMemo(() => {
    if (!Array.isArray(name)) {
      return name;
    }

    if (name.length <= 1) {
      return null; // Don't use localStorage for single variants - no choice to remember
    }

    return [...name].sort().join(':');
  }, [name]);

  const preferences = usePreferences();
  const defaultPrefix = type === 'variant' ? variantPrefPrefix : transformPref;
  const prefix = preferences?.prefix ? `${preferences?.prefix}_${type}` : defaultPrefix;

  const storageKey = key ? `${prefix}:${key}` : null;

  return useLocalStorageState(storageKey, initializer);
}
