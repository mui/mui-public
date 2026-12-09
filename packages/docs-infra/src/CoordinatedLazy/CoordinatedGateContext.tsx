'use client';

import * as React from 'react';
import type { SettleGate } from '../useCoordinated/createSettleGate';

/**
 * Provides the ambient settle gate that a {@link CoordinatedLazy} swap registers with when it
 * has no explicit `gate` prop.
 * A coordinator, for example, the `useStream()` controller, provides its gate here, so every
 * swap rendered beneath it reports into the same gate.
 * That's how a group's `loading` reflects each piece's swap without threading a `gate` prop
 * through every one.
 * Its value is `null` outside any coordinator, and the swap then registers only with the
 * page-global gate.
 */
export const CoordinatedGateContext = React.createContext<SettleGate | null>(null);

/** Returns the ambient settle gate, or `null` when there's no surrounding coordinator. */
export function useCoordinatedGate(): SettleGate | null {
  return React.useContext(CoordinatedGateContext);
}
