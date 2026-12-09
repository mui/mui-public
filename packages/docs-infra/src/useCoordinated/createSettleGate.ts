/**
 * The fallback ceiling of {@link createSettleGate}, in milliseconds.
 * If a registered source never settles, because its swap errored or hung, the gate opens
 * anyway after this time, so coordination can never be blocked forever.
 * It matches the coordinator's default `ultimateTimeoutMs`, and the value the module-global
 * `layoutShiftGate` shipped with.
 */
export const SETTLE_SAFETY_TIMEOUT_MS = 10_000;

/**
 * A reusable gate that opens when all sources have settled.
 *
 * The module-global, page-wide layout-shift gate (`layoutShiftGate`) is one instance, and
 * each `StreamController` and `CoordinatedLazy` swap registers with one too.
 * It behaves like the original layout-shift gate, plus two opt-in completion signals,
 * `expect` and `markLast`.
 * They're for sources that arrive over time, such as chunks streaming in across ticks,
 * rather than all within the initial hydration commit.
 *
 * In its lifecycle, a source calls `register()`, then calls the returned settle function
 * when it reaches its stable state.
 * The gate opens once every registered source has settled, and any completion constraint is
 * met.
 * It opens **once** and never closes again.
 * A source that registers after the gate has opened adopts the open state, rather than
 * closing it again for everyone: "all sources" means "all present by the initial settle".
 */
export interface SettleGate {
  /**
   * Registers a pending source, and returns an idempotent settle function.
   * Call it when the source reaches its stable state.
   * Calling it more than once does nothing.
   * Registering after the gate has opened returns a settle function that does nothing, and
   * doesn't close the gate again.
   */
  register(): () => void;
  /**
   * Returns whether the gate is open.
   * It's `true` before any source registers, with nothing to wait for, and once every
   * registered source has settled and any completion constraint is met.
   */
  isSettled(): boolean;
  /**
   * Returns a promise that resolves once {@link isSettled} is `true`.
   * It returns `null` synchronously when already settled, so callers can take a fast path,
   * mirroring the original `whenLayoutShiftsSettled()`.
   * It rejects with an `AbortError` if `signal` aborts first, so a superseding wait can be
   * abandoned.
   */
  whenSettled(signal?: AbortSignal): Promise<void> | null;
  /**
   * Declares how many sources register in total (**known-count** completion).
   * The gate then holds until at least `count` sources have registered and all have settled.
   * It then doesn't open during a momentary lull while later sources are still arriving, for
   * example, chunks streaming in across separate ticks.
   *
   * To hold the gate open indefinitely for an unknown-count stream, pass a non-finite value,
   * for example, `Number.POSITIVE_INFINITY`, then call {@link markLast} when the stream ends.
   */
  expect(count: number): void;
  /**
   * Signals the end, for **last-chunk** completion.
   * Once it's called, the gate opens as soon as every outstanding source has settled,
   * regardless of any `expect` count.
   * Use it to end an unknown-count stream held open with `expect(Infinity)`, or to finish
   * early, before an `expect(n)` count is reached.
   * It works on its own, without an earlier `expect()` call.
   */
  markLast(): void;
  /** Resets all state to the initial unarmed gate. It's test-only. */
  reset(): void;
}

/**
 * The options of {@link createSettleGate}.
 */
export interface CreateSettleGateOptions {
  /**
   * The fallback ceiling, in milliseconds, after which the gate opens even if a registered
   * source never settles.
   * By default, it's `SETTLE_SAFETY_TIMEOUT_MS`.
   */
  safetyTimeoutMs?: number;
  /**
   * Schedules the deferred settle check.
   * By default, it's `queueMicrotask()`, which batches a burst of same-tick registrations
   * before declaring the gate settled.
   * It's injectable, so tests can drive the check synchronously.
   */
  scheduleCheck?: (callback: () => void) => void;
}

/**
 * Creates an independent gate that opens when all sources have settled.
 * See {@link SettleGate} for the contract.
 *
 * It's isomorphic: it touches only `setTimeout()` and the injectable `scheduleCheck`
 * (`queueMicrotask()` by default), so it runs in tests and during SSR without the DOM.
 * Client-only consumers must never register during SSR.
 * That's why the page-wide layout-shift gate is touched only on the client.
 */
export function createSettleGate(options: CreateSettleGateOptions = {}): SettleGate {
  const safetyTimeoutMs = options.safetyTimeoutMs ?? SETTLE_SAFETY_TIMEOUT_MS;
  const scheduleCheck =
    options.scheduleCheck ??
    (typeof queueMicrotask === 'function'
      ? queueMicrotask
      : (callback: () => void) => {
          Promise.resolve().then(callback);
        });

  let pendingCount = 0;
  let registeredCount = 0;
  // `true` once at least one source has registered - until then there is
  // nothing to wait for and the gate reports settled.
  let armed = false;
  let settled = false;
  let checkScheduled = false;
  // Completion constraints layered on top of "every source settled":
  // `expectedCount` holds the gate until that many sources have registered
  // (known-count); `sawLast` is the standalone terminal that opens on the next
  // pending-zero regardless of the count (last-chunk).
  let expectedCount: number | null = null;
  let sawLast = false;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;
  const settleListeners = new Set<() => void>();

  function isComplete(): boolean {
    if (sawLast) {
      return true;
    }
    if (expectedCount !== null) {
      return registeredCount >= expectedCount;
    }
    return true;
  }

  function openGate(): void {
    if (settled) {
      return;
    }
    settled = true;
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    const listeners = Array.from(settleListeners);
    settleListeners.clear();
    for (const listener of listeners) {
      listener();
    }
  }

  function scheduleSettleCheck(): void {
    if (settled || checkScheduled) {
      return;
    }
    checkScheduled = true;
    // Defer past the current tick so a burst of same-tick registrations - or an
    // early settle that precedes a sibling's registration - all land before we
    // declare the gate settled.
    scheduleCheck(() => {
      checkScheduled = false;
      if (!settled && armed && pendingCount === 0 && isComplete()) {
        openGate();
      }
    });
  }

  return {
    register(): () => void {
      if (settled) {
        return () => {};
      }
      armed = true;
      pendingCount += 1;
      registeredCount += 1;
      if (safetyTimer === null && typeof setTimeout === 'function') {
        safetyTimer = setTimeout(openGate, safetyTimeoutMs);
      }

      let done = false;
      return () => {
        if (done) {
          return;
        }
        done = true;
        pendingCount -= 1;
        scheduleSettleCheck();
      };
    },

    isSettled(): boolean {
      return settled || !armed;
    },

    whenSettled(signal?: AbortSignal): Promise<void> | null {
      if (settled || !armed) {
        return null;
      }
      return new Promise<void>((resolve, reject) => {
        const onSettle = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        function onAbort() {
          settleListeners.delete(onSettle);
          reject(new DOMException('Settle gate wait aborted', 'AbortError'));
        }
        if (signal) {
          if (signal.aborted) {
            reject(new DOMException('Settle gate wait aborted', 'AbortError'));
            return;
          }
          signal.addEventListener('abort', onAbort);
        }
        settleListeners.add(onSettle);
      });
    },

    expect(count: number): void {
      expectedCount = count;
      scheduleSettleCheck();
    },

    markLast(): void {
      sawLast = true;
      scheduleSettleCheck();
    },

    reset(): void {
      pendingCount = 0;
      registeredCount = 0;
      armed = false;
      settled = false;
      checkScheduled = false;
      expectedCount = null;
      sawLast = false;
      if (safetyTimer !== null) {
        clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      settleListeners.clear();
    },
  };
}
