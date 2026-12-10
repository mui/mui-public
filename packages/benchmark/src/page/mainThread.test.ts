import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as PageApi from './index';

/**
 * Chromium's main-thread counters, as the runner's DevTools Protocol bridge reports them to the page.
 * Every reading costs the main thread a little task time, as a real one does.
 */
class FakeChromium {
  taskMs = 0;

  /** Task time each `Performance.getMetrics` call adds: the polling's own work. */
  readCostMs = 0.3;

  /** Runs before every reading: work that happens while the page waits. */
  onRead: () => void = () => {};

  /** A counter this Chromium doesn't report. */
  missing: string | null = null;

  send = async (method: string): Promise<unknown> => {
    if (method === 'Performance.enable') {
      return {};
    }
    if (method !== 'Performance.getMetrics') {
      throw new Error(`Unexpected DevTools Protocol command ${method}.`);
    }
    this.onRead();
    this.taskMs += this.readCostMs;
    const metrics = [
      { name: 'TaskDuration', value: this.taskMs / 1000 },
      { name: 'DevToolsCommandDuration', value: 0 },
      { name: 'LayoutCount', value: 0 },
      { name: 'RecalcStyleCount', value: 0 },
    ];
    return { metrics: metrics.filter((metric) => metric.name !== this.missing) };
  };
}

let page: typeof PageApi;
let chromium: FakeChromium;

/**
 * Loads a fresh page, built with the CPU warm-up on or off. In a built page, the plugin's vite
 * `define` replaces `process.env.BENCHMARK_CPU_WARMUP`; stubbing it here keeps the tests off the
 * shell's own value.
 */
async function loadPage({ cpuWarmup }: { cpuWarmup: boolean }) {
  vi.stubEnv('BENCHMARK_CPU_WARMUP', String(cpuWarmup));
  // The page runtime keeps its cases and its open window per page: a fresh page per test.
  vi.resetModules();
  page = await import('./index');
}

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  // What `--expose-gc` gives the page, which the sample collects garbage with first.
  vi.stubGlobal('gc', () => {});
  chromium = new FakeChromium();
  window.benchmarkCdp = chromium.send;
});

afterEach(() => {
  delete window.benchmarkCdp;
  delete window.benchmarkPage;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Lets the clock run until `promise` settles, as it would in a browser. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let settled = false;
  promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  while (!settled) {
    // A real task as well, for the messages the page resumes on.
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(1);
  }
  return promise;
}

/** Registers the cases, then samples the first one as the runner does. */
function sample(cases: Record<string, PageApi.BenchmarkRun>, name = Object.keys(cases)[0]) {
  for (const [caseName, run] of Object.entries(cases)) {
    page.benchmark(caseName, run);
  }
  page.markPageReady();
  return settle(window.benchmarkPage!.sample(name));
}

/** A case that measures `interaction` in a window and records its task time. */
function measuring(interaction: () => Promise<void> | void): Record<string, PageApi.BenchmarkRun> {
  const taskTime = new page.ScalarMetric({ name: 'task' });
  return {
    measure: async (context) => {
      await page.mainThreadTime(context);
      await interaction();
      taskTime.record((await page.mainThreadTimeEnd(context)).taskMs);
    },
  };
}

describe('mainThreadTime() / mainThreadTimeEnd()', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    await loadPage({ cpuWarmup: false });
  });

  it('counts the work in the window, and not its own polling for an idle thread', async () => {
    const { task } = await sample(
      measuring(() => {
        chromium.taskMs += 20;
      }),
    );
    // A reading or two of its own, not the 5 polls of the quiet stretch after the work: 1.5ms.
    expect(task).toBeGreaterThanOrEqual(20);
    expect(task).toBeLessThan(20 + 1);
  });

  it('counts trailing work that ends while it waits for an idle thread', async () => {
    let reads = 0;
    const { task } = await sample(
      measuring(() => {
        chromium.onRead = () => {
          reads += 1;
          // A deferred draw, seen by the second poll after the interaction.
          if (reads === 2) {
            chromium.taskMs += 10;
          }
        };
      }),
    );
    expect(task).toBeGreaterThanOrEqual(10);
    expect(task).toBeLessThan(10 + 1);
  });

  it('rejects a second window while one is open or still opening', async () => {
    const overlaps = new page.DiscreteMetric({ name: 'overlaps' });
    const { overlaps: rejected } = await sample({
      overlap: async (context) => {
        const opening = page.mainThreadTime(context);
        await expect(page.mainThreadTime(context)).rejects.toThrow('already open');
        await opening;
        await expect(page.mainThreadTime(context)).rejects.toThrow('already open');
        await page.mainThreadTimeEnd(context);
        overlaps.record(2);
      },
    });
    expect(rejected).toBe(2);
  });

  it('rejects mainThreadTimeEnd() before mainThreadTime() has opened its window', async () => {
    await expect(
      sample({
        unawaited: async (context) => {
          const opening = page.mainThreadTime(context);
          await page.mainThreadTimeEnd(context).finally(() => opening);
        },
      }),
    ).rejects.toThrow('before mainThreadTime() had opened its window');
  });

  it('rejects mainThreadTimeEnd() without a mainThreadTime()', async () => {
    await expect(
      sample({
        unmatched: async (context) => {
          await page.mainThreadTimeEnd(context);
        },
      }),
    ).rejects.toThrow('without a matching mainThreadTime()');
  });

  it('throws when the main thread never goes idle', async () => {
    chromium.onRead = () => {
      chromium.taskMs += 5;
    };
    await expect(sample(measuring(() => {}))).rejects.toThrow(
      'never went idle for 100ms within 5000ms: its task time kept advancing',
    );
  });

  it('throws on a missing counter, rather than reading it as 0', async () => {
    chromium.missing = 'TaskDuration';
    await expect(sample(measuring(() => {}))).rejects.toThrow(
      'Chromium reported no "TaskDuration" performance counter',
    );
  });

  it('fails the sample that leaves a window open, and not the next one', async () => {
    const recorded = new page.DiscreteMetric({ name: 'recorded' });
    const cases: Record<string, PageApi.BenchmarkRun> = {
      forgets: async (context) => {
        await page.mainThreadTime(context);
        recorded.record(1);
      },
      closes: async (context) => {
        await page.mainThreadTime(context);
        await page.mainThreadTimeEnd(context);
        recorded.record(1);
      },
    };
    await expect(sample(cases, 'forgets')).rejects.toThrow(
      'Benchmark "forgets" left a mainThreadTime() window open',
    );
    await expect(settle(window.benchmarkPage!.sample('closes'))).resolves.toEqual({ recorded: 1 });
  });
});

describe('CPU warm-up', () => {
  // The spin reads the real clock, which a faked one would never let finish.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    performance.clearMeasures();
  });

  const end = (entry: PerformanceEntry) => entry.startTime + entry.duration;

  /** Samples a case that opens and closes a window, noting when each counter reading was taken. */
  async function sampleWindow() {
    const reads: number[] = [];
    chromium.onRead = () => {
      reads.push(performance.now());
    };
    let opened = 0;
    await sample(
      measuring(() => {
        opened = performance.now();
      }),
    );
    return {
      reads,
      opened,
      warmUps: performance.getEntriesByName('warm-up'),
      run: performance.getEntriesByName('run')[0],
    };
  }

  it("spins before a case's run, and inside mainThreadTime() before the window opens", async () => {
    await loadPage({ cpuWarmup: true });
    const { reads, opened, warmUps, run } = await sampleWindow();

    expect(warmUps).toHaveLength(2);
    const [beforeRun, beforeWindow] = warmUps;
    expect(beforeRun.duration).toBeGreaterThanOrEqual(200);
    expect(end(beforeRun)).toBeLessThanOrEqual(run.startTime);
    // After the wait for an idle thread, which read the counters, and before the reading the
    // window opens on, so that the spinning isn't counted.
    expect(reads.some((read) => read >= run.startTime && read <= beforeWindow.startTime)).toBe(
      true,
    );
    expect(reads.some((read) => read >= end(beforeWindow) && read <= opened)).toBe(true);
  });

  it('spins for the full 200ms where float rounding puts `start + 200` under it', async () => {
    // A 1ms-step clock from 1848.7ms: every reading plus 200 crosses 2048, where doubles lose a bit
    // of precision, so for each one `(start + 200) - start` is 199.99999999999977.
    let now = 1848.7;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => {
      const reading = now;
      now += 1;
      return reading;
    });
    try {
      await loadPage({ cpuWarmup: true });
      const ran = new page.DiscreteMetric({ name: 'ran' });
      await sample({ run: () => ran.record(1) });
    } finally {
      clock.mockRestore();
    }
    const [warmUp] = performance.getEntriesByName('warm-up');
    expect(warmUp.duration).toBeGreaterThanOrEqual(200);
  });

  it('does not spin when the pages are built with it off', async () => {
    await loadPage({ cpuWarmup: false });
    const { warmUps } = await sampleWindow();
    expect(warmUps).toHaveLength(0);
  });
});
