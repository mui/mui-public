'use client';

import * as React from 'react';
import type { SettleGate } from './createSettleGate';
import { pageSettleGate } from './pageSettleGate';

/**
 * Registers the calling component as a source on a settle gate, and releases it once
 * `settled` is `true`.
 * It generalizes `useCoordinatedLazy()`: registration happens on mount and the release is
 * idempotent, so a component that unmounts before settling can't hold the gate open.
 * By default, it uses the page-global {@link pageSettleGate}.
 * Pass `null` to opt out of registration entirely, for example, when a swap conditionally
 * registers with a controller gate that may be absent.
 */
export function useSettleGate(settled: boolean, gate: SettleGate | null = pageSettleGate): void {
  const settleRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    if (!gate) {
      return undefined;
    }
    settleRef.current = gate.register();
    return () => {
      // Idempotent - doubles as a release when the component unmounts before it
      // ever settled, so it can't hold the gate open for the rest of the page.
      settleRef.current?.();
      settleRef.current = null;
    };
  }, [gate]);

  React.useEffect(() => {
    if (settled) {
      settleRef.current?.();
    }
  }, [settled]);
}
