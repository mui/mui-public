'use client';

import * as React from 'react';
import { createSettleGate } from '../useCoordinated/createSettleGate';
import { CoordinatedGateContext } from '../CoordinatedLazy/CoordinatedGateContext';
import type { UseStreamControllerOptions, UseStreamControllerResult } from './types';

/**
 * Scopes a group of chunks, so the page can tell when they have all loaded.
 *
 * It returns a `Controller` provider to wrap the chunks in, and a reactive `loading` flag
 * that stays `true` until every registered chunk settles.
 * The provider supplies the controller's gate as the ambient gate, through
 * `CoordinatedGateContext`.
 * Chunks rendered inside then register their swap with it through `CoordinatedLazy`, without
 * a `gate` prop.
 * Completion resolves through the gate's **known-count** signal (`knownCount`), or its
 * **last-chunk** signal (`streaming` and `markLast`).
 * With neither, it opens as soon as the chunks present in the initial commit all settle.
 * Each chunk also registers with the page-global gate through `CoordinatedLazy`, so a
 * page-wide coordinated commit waits for them too.
 */
export function useStreamController(
  options: UseStreamControllerOptions = {},
): UseStreamControllerResult {
  const { knownCount, streaming = false, safetyTimeoutMs } = options;

  // One gate per controller instance, configured once with its completion mode.
  const [gate] = React.useState(() => {
    const instance = createSettleGate(safetyTimeoutMs != null ? { safetyTimeoutMs } : undefined);
    if (knownCount != null) {
      instance.expect(knownCount);
    } else if (streaming) {
      // Hold open for an unknown-count stream until markLast.
      instance.expect(Number.POSITIVE_INFINITY);
    }
    return instance;
  });

  // Stable provider that hands this instance's gate down as the ambient gate
  // (created once; `gate` is stable for the controller's lifetime).
  const [Controller] = React.useState(
    () =>
      function StreamControllerProvider({ children }: { children: React.ReactNode }) {
        return (
          <CoordinatedGateContext.Provider value={gate}>{children}</CoordinatedGateContext.Provider>
        );
      },
  );

  const [loading, setLoading] = React.useState(() => knownCount !== 0);

  React.useEffect(() => {
    // Chunks register in their own (child) effects, which run before this
    // (parent) effect - so by now the gate reflects every chunk present in the
    // initial commit. These setState calls cannot move to render: at render
    // time the gate is still unarmed, so `gate.isSettled()` returns `true` and a
    // render-time derivation would wrongly report 'done' immediately. Only after
    // the child effects register does the gate reflect the initial-commit chunks.
    /* eslint-disable react-hooks/set-state-in-effect -- gate.isSettled() only reflects child chunks after their (child) effects register them; this parent effect runs after, so the value is unavailable during render */
    if (gate.isSettled()) {
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    let cancelled = false;
    const wait = gate.whenSettled();
    if (wait) {
      wait
        .then(() => {
          if (!cancelled) {
            setLoading(false);
          }
        })
        .catch(() => {});
    } else {
      setLoading(false);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    return () => {
      cancelled = true;
    };
  }, [gate]);

  const markLast = React.useCallback(() => gate.markLast(), [gate]);
  const setKnownCount = React.useCallback((count: number) => gate.expect(count), [gate]);

  return { Controller, loading, gate, markLast, setKnownCount };
}
