import { requestIdle } from '../useCoordinated/scheduleTasks';

interface ScheduleDeferredPrecomputeOptions {
  root: HTMLElement | null | undefined;
  enhanceAfter: 'init' | 'stream' | 'hydration' | 'idle' | undefined;
  trigger: 'visible' | 'interaction';
  load: () => void;
  timeout: number;
}

const ENGAGE_EVENTS = ['pointerdown', 'focusin'];
const INTENT_EVENTS = ['pointerover', ...ENGAGE_EVENTS];

/**
 * Schedules deferred precompute off the critical path, unless your users engage first.
 * Under `trigger: 'interaction'` only hover, press, or focus starts it.
 */
export function scheduleDeferredPrecompute({
  root,
  enhanceAfter,
  trigger,
  load,
  timeout,
}: ScheduleDeferredPrecomputeOptions) {
  let started = false;
  let cancelScheduledLoad: (() => void) | undefined;
  let observer: IntersectionObserver | undefined;
  const events = trigger === 'interaction' ? INTENT_EVENTS : ENGAGE_EVENTS;

  function removeInteractionListeners() {
    for (const type of events) {
      root?.removeEventListener(type, startLoad);
    }
  }

  function startLoad() {
    if (started) {
      return;
    }
    started = true;
    cancelScheduledLoad?.();
    observer?.disconnect();
    removeInteractionListeners();
    load();
  }

  function scheduleLoad() {
    if ((enhanceAfter ?? 'idle') === 'idle') {
      cancelScheduledLoad = requestIdle(startLoad, { timeout });
    } else {
      startLoad();
    }
  }

  const controls = {
    start: startLoad,
    cancel() {
      cancelScheduledLoad?.();
      observer?.disconnect();
      removeInteractionListeners();
    },
  };

  for (const type of events) {
    root?.addEventListener(type, startLoad, { passive: true });
  }

  if (root && trigger === 'interaction') {
    return controls;
  }

  if (!root || typeof IntersectionObserver === 'undefined') {
    scheduleLoad();

    return controls;
  }

  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer?.disconnect();

        scheduleLoad();
      }
    },
    { rootMargin: '400px 0px' },
  );
  observer.observe(root);

  return controls;
}
