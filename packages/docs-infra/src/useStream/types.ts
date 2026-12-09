import type * as React from 'react';
import type { SettleGate } from '../useCoordinated/createSettleGate';

// The source a chunk loads from is defined at the single-chunk layer; re-exported
// here so a consumer driving the client list with `useStream` imports it from the
// same place.
export type { StreamSource, StreamUrlsResult } from '../CoordinatedLazy/types';

/** The options of `useStreamController()`. */
export interface UseStreamControllerOptions {
  /**
   * The total number of chunks that register (**known-count** completion).
   * The controller stays `loading` until that many have registered and all have settled.
   * Use it when the chunk count is known up front.
   */
  knownCount?: number;
  /**
   * Whether to hold the controller `loading` for an unknown-count stream until `markLast` is
   * called (**last-chunk** completion).
   * It's ignored when `knownCount` is set.
   * Use it for a streaming loader that pushes chunks over time and signals the end when its
   * generator returns.
   */
  streaming?: boolean;
  /**
   * The coordination channel forwarded to chunks for cross-instance commits, for example, a
   * later page-wide change landing together.
   * `null` opts out.
   */
  channelKey?: string | null;
  /** The safety timeout of the gate, in milliseconds, which overrides the default. */
  safetyTimeoutMs?: number;
}

/** The result of `useStreamController()`. */
export interface UseStreamControllerResult {
  /**
   * The provider that scopes chunk registration to this controller.
   * It supplies the controller's gate as the ambient gate, so chunks rendered inside register
   * their swap with it, through `CoordinatedLazy`, without a `gate` prop.
   */
  Controller: React.ComponentType<{ children: React.ReactNode }>;
  /** Whether any registered chunk is still loading. It's `false` once all settle. */
  loading: boolean;
  /** The controller's settle gate, also provided as the ambient gate. */
  gate: SettleGate;
  /** Marks the last chunk as arrived, which ends a streaming controller. */
  markLast: () => void;
  /** Declares or adjusts the total chunk count, for known-count completion. */
  setKnownCount: (count: number) => void;
}
