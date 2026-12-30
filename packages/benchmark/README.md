# Benchmark

Two ways to measure, while repositories move from the first to the second.

**Under Vitest** — a React component benchmarking tool built on Vitest and Playwright, using React's
profiling build to capture render durations against your source. Everything up to
[the `benchmark` CLI](#the-benchmark-cli) covers it. It uploads version 1 of the `benchmark` report.

**The `benchmark` CLI** — `benchmark()` and `reactBenchmark()` files, the working tree against a baseline
commit, both **built** and installed the way a consumer gets them, sampled alternately in one browser
run and compared on paired differences. It uploads version 2 of the `benchmark` report. A repository
uploads one version or the other; the dashboard reads each by its version.

## Features

- Measures React component render durations using `React.Profiler`
- Captures paint metrics via the [Element Timing API](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceElementTiming)
- Runs in a real Chromium browser via Playwright
- Uses React's profiling build to report render durations, or its production build (`reactProfiling: false`) to measure what users ship
- IQR-based outlier removal for stable results
- Configurable warmup and measurement runs
- JSON results output

## Usage

### Setup

Create a `vitest.config.ts`:

```ts
import { createBenchmarkVitestConfig } from '@mui/internal-benchmark/vitest';

export default createBenchmarkVitestConfig();
```

### Writing benchmarks

Create `*.bench.tsx` files:

```tsx
import * as React from 'react';
import { benchmark } from '@mui/internal-benchmark';

function MyComponent() {
  return (
    <div>
      {Array.from({ length: 100 }, (_, i) => (
        <span key={i}>{i}</span>
      ))}
    </div>
  );
}

benchmark('MyComponent mount', () => <MyComponent />);
```

The second argument is a render function (not an element) — it's called on each iteration to produce a fresh React element.

### Interactions

To benchmark re-renders, pass an interaction callback:

```tsx
benchmark(
  'Counter click',
  () => <Counter />,
  async () => {
    document.querySelector('button')?.click();
  },
);
```

The interaction context has `cdp`, the Chrome DevTools Protocol on the session that drives the page.
For input that should behave like a real mouse or trackpad, send a gesture: the browser generates the
whole event sequence itself at frame cadence, one command per gesture. Its distances point the other
way from a wheel's: a negative `yDistance` scrolls down.

```tsx
benchmark(
  'Chart zoom',
  () => <Chart />,
  async ({ cdp }) => {
    await cdp.send('Input.synthesizeScrollGesture', {
      x: 400,
      y: 300,
      yDistance: -600,
      gestureSourceType: 'mouse',
    });
  },
);
```

A gesture's event count follows what the browser coalesced, so its render count can vary from one
iteration to the next. Wait for the mount to be painted — `await waitForElementTiming('default')` —
before starting a gesture on something the case just rendered; until then, the browser may not route
the gesture to it.

The same session can throttle the CPU, or read the engine's own counters as a custom metric.

```tsx
const layouts = new DiscreteMetric({ name: 'layout:count' });

benchmark(
  'Grid scroll',
  () => <Grid />,
  async ({ cdp }) => {
    await cdp.send('Performance.enable');
    const count = async () => {
      const { metrics } = (await cdp.send('Performance.getMetrics')) as {
        metrics: Array<{ name: string; value: number }>;
      };
      return metrics.find((metric) => metric.name === 'LayoutCount')!.value;
    };
    const before = await count();
    await cdp.send('Input.synthesizeScrollGesture', {
      x: 400,
      y: 300,
      yDistance: -2000,
      gestureSourceType: 'mouse',
    });
    layouts.record((await count()) - before);
  },
);
```

A setting a case changes this way, such as CPU throttling, stays on the tab for later samples and for
the other cases sampled in it, those of a `compare()` too: a case that changes one sets it every time.

Every `cdp.send()` resolves in a task of its own. The runner delivers a result through a DevTools
command, and Chromium bills code that runs inside one to `DevToolsCommandDuration` rather than to the
page, so main-thread task time (`TaskDuration` less `DevToolsCommandDuration`) would otherwise miss
whatever a case does right after an awaited call. `test/benchmark/src/accounting` checks this on every
run.

### Scoping which renders are measured

By default a benchmark records every React render and paint, from the mount through the whole interaction. To measure only part of an interaction — or to exclude the mount — pause and resume recording from the interaction callback:

```tsx
benchmark(
  'Combobox type',
  () => <Combobox />,
  async ({ pauseReactRecording, resumeReactRecording, waitForElementTiming }) => {
    pauseReactRecording(); // stop recording the settling re-renders
    await openMenu();
    resumeReactRecording(); // measure only what follows
    await type('hello');
    await waitForElementTiming('results');
  },
);
```

`pauseReactRecording()` / `resumeReactRecording()` toggle only the harness's React render and `bench:paint` recording — your own custom metrics keep recording. They are a strict pair: pausing while already paused, or resuming while already active, throws (this catches unbalanced calls early).

To exclude the mount itself, start paused with the `reactRecordingPaused` option and resume at the point you care about — the mount is captured before the interaction callback runs, so pausing inside the callback can't drop it:

```tsx
benchmark(
  'Combobox type',
  () => <Combobox />,
  async ({ resumeReactRecording }) => {
    await openMenu(); // mount + open: not recorded
    resumeReactRecording();
    await type('hello'); // only these renders/paint recorded
  },
  { reactRecordingPaused: true },
);
```

### Paint metrics

By default, `bench:paint` measures the time from just before a React mount to the `paintTime` of
an invisible marker mounted alongside the component. The [Element Timing API](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceElementTiming)
reports that timestamp at the end of the browser's rendering update. The measured interval includes
the React commit, style calculation and layout. Content that loads asynchronously can appear later.

When recording the mount, both Vitest's `benchmark()` and the CLI's `reactBenchmark()` wait for
`requestAnimationFrame` before starting the timer and mounting. Otherwise a faster unmount in one
iteration can start the next timer earlier in the frame, making the same paint look slower.
The wait adds to the run's wall time but stays out of `bench:paint`.

This also applies when an interaction callback waits for a named paint marker. If the callback
immediately requests another animation frame, that work runs in a later frame. Cases that start
with `reactRecordingPaused: true` mount immediately after setup and can resume recording when the
interaction starts. Compare paint results only between runs that schedule the mount the same way.

The harness owns the `bench:` namespace, so avoid it for your own metric names.

You can track additional paint metrics by placing `<ElementTiming>` markers and awaiting them in an interaction callback. The component renders an invisible `<span>` that fires in the same paint frame as its surrounding content.

```tsx
import { benchmark, ElementTiming } from '@mui/internal-benchmark';

function MyComponent() {
  return (
    <div>
      <ElementTiming name="my-component" />
      {/* ... */}
    </div>
  );
}

benchmark(
  'MyComponent mount',
  () => <MyComponent />,
  async ({ waitForElementTiming }) => {
    await waitForElementTiming('my-component');
  },
);
```

This produces a `bench:paint#my-component` sub-series alongside the automatic `bench:paint`.

`waitForElementTiming` accepts an optional `timeout` in milliseconds (default: 5000). Pass `0` or `Infinity` to rely on the test timeout instead.

### Custom metrics

Record your own measurements — a timing, a count, anything measured inside or outside React — from a plain `it()` loop or from inside a `benchmark()`. There are two primitives:

- `ScalarMetric` — a continuous value (timings, sizes).
- `DiscreteMetric` — a count of events, formatted as a whole number.

Both record values with `record(value)`. `ScalarMetric` additionally offers `time()`/`timeEnd()` — a `console.time`-style shortcut that records the elapsed milliseconds for you.

```tsx
import { it } from 'vitest';
import { ScalarMetric, DiscreteMetric } from '@mui/internal-benchmark';

const duration = new ScalarMetric({
  name: 'work_duration',
  format: { style: 'unit', unit: 'millisecond' }, // Intl.NumberFormatOptions
  alarm: { direction: 'lowerIsBetter', warn: 0.1, error: 0.25 }, // warn >10%, error >25%
});

const clicks = new DiscreteMetric({ name: 'button_clicks' });

it('measures work', () => {
  for (let i = 0; i < 100; i += 1) {
    duration.time();
    runWork();
    duration.timeEnd(); // records the elapsed milliseconds

    clicks.record(countClicks()); // a discrete count per run
  }
});
```

A metric is declared once (typically at module scope) and reused across tests and iterations. `record()` attaches the value to whichever test is running, so the same instance works in any `it()`.

You can also `record()` or `time()` from inside a `benchmark()` render function or interaction callback. Values recorded during warmup iterations are excluded automatically, just like renders and `bench:paint`, so a metric recorded once per iteration yields exactly `runs` samples.

#### Metric configuration

- `name` — the metric's report key (**required**).
- `format` — an [`Intl.NumberFormatOptions`](https://developer.mozilla.org/en-US/docs/Web/API/Intl/NumberFormat/NumberFormat) object used to display the value.
- `alarm` — opts the metric into regression flagging. Omit it and the metric is informational (its diff is shown but never flagged). Holds:
  - `direction` — `'lowerIsBetter'` (default) or `'higherIsBetter'`.
  - `warn` — softer band, for version 1 reports only; a regression past it is flagged as a warning.
  - `error` — harder band; a regression past it is flagged as an error.
  - Bands are relative fractions for scalar metrics (`0.1` = 10%) and absolute count deltas for discrete metrics (`1`, `2`). Either band is optional.

How a regression is judged depends on which report the repository uploads:

- **Version 1** (this Vitest reporter) compares the two runs' means. A scalar metric's change must pass a band; with neither band set, `error` is the dashboard's ±20% noise band. A discrete metric flags any change in its mean.
- **Version 2** ([the `benchmark` CLI](#the-benchmark-cli)) first needs the metric's confidence interval to lie wholly on the worse side; the `error` band then applies to the end of that interval nearest zero, so a change alarms only once it is confidently that large. Without an `error` band, a scalar metric uses 5% and a discrete one alarms on any confirmed change in its count. Version 2 has no `warn`: the dashboard colors every confirmed change for the worse, and the PR comment shows only alarms. A benchmark can override a metric's alarm for itself; see [Choosing what alarms](#choosing-what-alarms).

Alarms are evaluated against the baseline when the PR comment is generated, not during the local `vitest run` — a regression never fails the test suite locally. In a version 1 PR comment, `error`-band regressions surface as failures and `warn`-band regressions as warnings.

#### Sub-series

Pass `record(value, { id })` to split one metric into labeled sub-series, reported as `name#id`. For `ScalarMetric.time()`/`timeEnd()`, pass a label that maps to the same `id`:

```tsx
const phase = new ScalarMetric({ name: 'render_phase' });

phase.time('header');
renderHeader();
phase.timeEnd('header'); // -> render_phase#header
```

Custom metrics are aggregated in the browser and only the resulting stats cross to the runner, so the amount of data is independent of how many values you record.

### Options

```tsx
benchmark('name', renderFn, interaction, {
  runs: 20, // measurement iterations (default: 20)
  warmupRuns: 10, // warmup iterations before measuring (default: 10)
  reactRecordingPaused: false, // start with React render/paint recording paused (default: false)
  afterEach: () => {
    /* cleanup between iterations */
  },
});
```

### Running

```bash
vitest run
```

### Profiling in DevTools

To profile a benchmark case by hand with the browser DevTools instead of running the automated measurement loop, enable profile mode. It opens a **headed** Chromium window with DevTools already open, and replaces the measurement loop with an interactive control panel:

```bash
BENCHMARK_PROFILE=true vitest run -t "MyComponent mount"
```

Each `benchmark()` case renders a toolbar pinned to the top of the page with **Render**, **Finish**, and (when the case has an interaction) **Run interaction** buttons. The **Render** button toggles between mounting and unmounting (it reads **Unmount** while the component is mounted). The component under test stays unmounted until you click **Render**, so the flow is:

1. Switch to the DevTools **Performance** tab and start recording.
2. Click **Render** — this mounts the component (the thing you're profiling).
3. Stop the recording and inspect. Toggle **Unmount** / **Render** to capture more frames, or **Run interaction** to profile a re-render.
4. Click **Finish** to end the case and move to the next one.

Filter to a single case with Vitest's `-t "<name>"` (or by file) so the window isn't shared across many cases. Profiling shares the same minimal launch args as measurement (V8 optimization and the GPU stay on for both), so the profiler reflects realistic performance; it differs only by running headed — DevTools open, in a full desktop viewport (below) — so its absolute numbers aren't directly comparable to a measurement run.

Both modes render at a 1920x1080 viewport by default (instead of Vitest's phone-sized 414x896). Set `viewport` (or the `BENCHMARK_VIEWPORT` env var) to change it; in profile mode the headed browser window is also sized to match so the full render is visible:

```bash
BENCHMARK_PROFILE=true BENCHMARK_VIEWPORT=2560x1440 vitest run -t "MyComponent mount"
```

Profile mode is also settable via the `profile` config option:

```ts
export default createBenchmarkVitestConfig({
  profile: true,
  viewport: { width: 2560, height: 1440 },
});
```

### Configuration

`createBenchmarkVitestConfig` accepts:

- `outputPath` — path for JSON results (default: `benchmarks/results.json`). Also settable via `BENCHMARK_OUTPUT_PATH`.
- `baselinePath` — path to a prior results JSON file to inline as the comparison base (see [Baseline comparisons](#baseline-comparisons)). Also settable via `BENCHMARK_BASELINE_PATH`.
- `launchArgs` — additional browser launch arguments
- `profile` — run an interactive profiling session in a headed browser with DevTools instead of measuring (see [Profiling in DevTools](#profiling-in-devtools)). Also settable via `BENCHMARK_PROFILE=true`.
- `viewport` — `{ width, height }` browser viewport (and window size in profile mode), applied to both modes. Defaults to `1920x1080`. Also settable via `BENCHMARK_VIEWPORT` (for example, `2560x1440`).
- `reactProfiling` — whether to run React's profiling build, `true` by default (see [Choosing the React build](#choosing-the-react-build)). Also settable via `BENCHMARK_REACT_PROFILING=false`.

#### Choosing the React build

React only reports render durations from its profiling build, so that is the default: `react-dom/client` is aliased to `react-dom/profiling`. That build also adds a few microseconds to every component render. It slows down code that renders through React and not code that draws outside it (canvas or imperative DOM), so it skews a comparison between the two.

Set `reactProfiling: false` (or `BENCHMARK_REACT_PROFILING=false`) to run the build users ship. React render durations are then not reported, `bench:paint` and custom metrics are, and a case whose recording captures no renders no longer fails. Compare results only with results from the same build. `benchmarkPlugin()` takes the same option for the `benchmark` CLI.

A case whose only metric is React render duration records nothing under the production build, and fails. That is a case that starts with `reactRecordingPaused` and resumes recording after its paint, for example to time the renders of a scroll. Keep such cases on the profiling build, or have them record a metric of their own.

To override standard Vitest options (for example, `include`, `testTimeout`, `headless`), use `mergeConfig`:

```ts
import { mergeConfig } from 'vitest/config';
import { createBenchmarkVitestConfig } from '@mui/internal-benchmark/vitest';

export default mergeConfig(createBenchmarkVitestConfig(), {
  test: {
    include: ['**/*.perf.tsx'],
  },
});
```

### Baseline comparisons

Benchmark runs are noisy across machines. To get a clean comparison in a PR, run the baseline benchmark in the _same_ CI job as the head: the results are inlined into the head upload as a `base` field, and the dashboard / PR comment render the comparison without fetching a separate base artifact from S3.

```bash
# in a PR CI job
git worktree add /tmp/base $BASE_SHA
(cd /tmp/base && pnpm install && BENCHMARK_OUTPUT_PATH=/tmp/base-bench.json pnpm test:bench)
BENCHMARK_BASELINE_PATH=/tmp/base-bench.json pnpm test:bench   # head run, inlines base
```

The feature is opt-in — without `BENCHMARK_BASELINE_PATH` (or the `baselinePath` config option), the dashboard falls back to fetching the base from S3 by merge-base SHA as before.

## The `benchmark` CLI

The `benchmark` CLI measures a harness package's `*.bench.tsx` files across two builds of the workspace:
the working tree and a baseline. Run it from the harness, whose vite config uses the plugin:

```js
// vite.config.mjs
import { defineConfig } from 'vite';
import { benchmarkPlugin } from '@mui/internal-benchmark/vitePlugin';

export default defineConfig({ plugins: [benchmarkPlugin()] });
```

```bash
benchmark --baseline "$(code-infra baseline)"
```

### Defining cases

Benchmark files import `@mui/internal-benchmark/page`. `benchmark()` registers a case: the runner
calls its function once per sample, and the case records what it measures through a `ScalarMetric`
or `DiscreteMetric`. Nothing is measured implicitly, and a sample that records nothing fails.

```tsx
import { benchmark, ScalarMetric } from '@mui/internal-benchmark/page';

const parseTime = new ScalarMetric({ name: 'json:parse', alarm: {} });

benchmark('parse', () => {
  parseTime.time();
  JSON.parse(payload);
  parseTime.timeEnd();
});
```

`reactBenchmark()` wraps it for React: every sample mounts the element, runs the interaction, waits
for the paint and unmounts, and records `render` (total render duration), `render:count` and
`bench:paint`, plus a `render:<phase>` split when there is more than one phase. It takes the same
arguments as the Vitest `benchmark()` — so moving a file over is a rename and a new import.

```tsx
import { reactBenchmark } from '@mui/internal-benchmark/page';

reactBenchmark('mount', () => <Grid rows={1000} />);
reactBenchmark(
  'scroll',
  () => <Grid rows={1000} />,
  async ({ cdp }) => {
    await cdp.send('Input.synthesizeScrollGesture', {
      x: 100,
      y: 100,
      yDistance: -2000,
      gestureSourceType: 'mouse',
    });
  },
);
```

`compare()` measures cases against each other — one library's implementation against another's —
on the working tree's build, instead of each against its baseline. The first case is the reference.

```tsx
compare('scatter', [
  reactBenchmark('ours', () => <OurScatter points={points} />),
  benchmark('other', async () => {
    const { renderScatter } = await import('other-charts');
    // …
  }),
]);
```

Every page load runs the whole benchmark file, so a static import reaches every case. Import what
only one case needs inside that case, before the part it times: it then loads where that case runs
only.

A `compare()` reports its cases in the order it lists them, the reference first. For every metric,
each case has its median and how many times the reference's it is: `2.31× slower ±1.4%`, `1.2× faster
±3.0%`, or `higher` and `lower` for a metric that isn't a duration. The ratio is the geometric mean of
the per-round ratios, and the precision the factor its interval spans either way: `±1.4%` means
between `2.31 ÷ 1.014` and `2.31 × 1.014`. Where the interval spans 1×, the case reads `no difference
detected`; where a round measured 0, which no ratio can be taken of, `—`. No case is ranked: the
metric that decides depends on the question, and a noisy one shows a wide precision rather than a
confident order.

### How it measures

The plugin generates a page per benchmark file under `src/__bench__/`. A benchmark file that imports
`vitest`, or the Vitest entry `@mui/internal-benchmark`, fails the build. The runner drives Chromium
through Playwright and runs a file's benchmarks in one tab. Every round, it loads each build's page
once and samples every benchmark of the file that is still sampling there, with garbage collected
right before each sample; the cases of a `compare()` share the working tree's page. Benchmarks run in
the order the file declares them. A page is loaded afresh every round, and every variant runs in the same renderer process.
Whatever a page or a process holds on to — the JIT tier its code settled into, the heap it grew —
then never favours one variant for the whole benchmark, which the paired rounds below could not tell
from a real difference. A file's benchmarks do share a page within a round, so code one of them
warmed can speed up the next: a file is a unit of related benchmarks, and an unrelated one belongs in
a file of its own.

Every variant is sampled once per round, in a shuffled order, and a difference is judged on the
per-round differences rather than on two independent sets of samples. Whatever the machine was doing
during a round — thermal throttling, a background process — then affects both sides of it and cancels
out.

Every interval is 99%. The level is fixed rather than tightened for every comparison a run holds,
so adding benchmarks doesn't make each one sample longer. What keeps a run of unchanged code from
alarming is mostly the alarm's bands: the interval's near end has to reach them, so noise has to fake
a change bigger than the band, not just one beyond zero. The nightly A/A job tracks how often a run
of unchanged code alarms anyway.

Only differences that can raise an alarm — an alarmed metric of a benchmark measured against the
baseline — keep a run sampling past `sampleSize`. The rest are there to read: a `compare()`, or a
benchmark without alarmed metrics, stops at `sampleSize`, and the run page shows how precise its
numbers got.

Run it with at least 3 logical CPUs (vCPUs in CI); it warns with fewer. On 2, V8's background
compilers are starved, so how fast the same code runs depends on how its compilation happened to go,
which costs the results precision.

#### Warming the CPU up

Apple Silicon runs its cores about half as fast after they have idled for ~200ms, and a sample starts
after a pause: the garbage collection before it, or a wait for an idle main thread. Short work that
starts right away, such as a mount, would then run on a slow core, and how much that costs depends on
the shape of the work rather than on its amount. So on macOS on Apple Silicon, the harness spins the
CPU for 200ms right before what it times, as Speedometer 3 does (`warmupBeforeSync`); 50ms was measured
not to be enough. It spins only where the harness's timing starts: before a case's `run`, and inside
[`mainThreadTime()`](#measuring-the-main-thread) after its wait. That keeps it out of what is timed,
which is also why it is not for a benchmark to call. It doesn't cover timing that starts later in a
sample: a `reactRecordingPaused` case's renders and paint, timed from `resumeReactRecording()`, or a
case's own clock read after an `await`.

Set `cpuWarmup` on `benchmarkPlugin()`, or `BENCHMARK_CPU_WARMUP`, to force it on or off:
`BENCHMARK_CPU_WARMUP=1` to find out whether another machine needs it, or on Apple Silicon under an
x64 Node (Rosetta), which reads as another architecture; `0` to measure without it. Compare results
only with results run the same way. The Vitest harness never warms up.

#### Measuring the main thread

`mainThreadTime(context)` and `mainThreadTimeEnd(context)` from `@mui/internal-benchmark/page`
measure the main thread's task time between them, read from Chromium's activity counters.
`mainThreadTime()` waits for an idle thread first, so earlier work such as the mount isn't counted;
`mainThreadTimeEnd()` waits for the thread to fall idle again, so trailing work is. Each wait throws
when the thread hasn't been quiet for 100ms within 5s, trailing work included: under an endless
animation, or work that long, such as under heavy CPU throttling. Task time counts the work of code that
draws outside React as well, which render durations don't see, so it compares any two implementations
of an interaction. Nothing is recorded: record what `mainThreadTimeEnd()` returns.

```tsx
const interactionTask = new ScalarMetric({ name: 'task:interaction', alarm: {} });

reactBenchmark(
  'zoom',
  () => <Chart />,
  async (context) => {
    await mainThreadTime(context);
    await zoom(context);
    interactionTask.record((await mainThreadTimeEnd(context)).taskMs);
  },
);
```

One window is open at a time: `mainThreadTime()` throws while one is open or still opening, and a
sample that leaves one open fails. Await `mainThreadTime()`: `mainThreadTimeEnd()` throws when it is
called before the window has opened, which would then miss the work in it.

### Sampling

How many rounds a benchmark is measured for adapts to its results, the way tachometer's
auto-sampling does. After `sampleSize` rounds, rounds keep being added while a difference that can
raise an alarm is unsettled, until `timeout` minutes after the benchmark began sampling. The
`sampleSize` rounds count toward that time but always run, even past it. A difference is settled
once its interval lies entirely past its alarm's `error` band on the worse side, or entirely short
of it: known to alarm, or known not to. Improvements never keep a run going.
A scalar metric's alarm without a band uses 5%; a discrete one's settles against zero, which an
unchanged count does at once. Differences that can't alarm, in a `compare()` or a metric without an alarm, never
keep a run going.

| Option       | Default | Meaning                                                                     |
| :----------- | :------ | :-------------------------------------------------------------------------- |
| `sampleSize` | `50`    | Rounds measured before deciding whether to continue                         |
| `timeout`    | `3`     | Minutes a benchmark may sample for while an alarmed difference is unsettled |

They are set per benchmark: the last argument of `benchmark()` and `compare()`, and among
`reactBenchmark()`'s options. A compared case is sampled as its `compare()` asks, so setting its own
is an error. `--sample-size` and `--timeout` set them for the benchmarks that don't set their own, as
Vitest's `--testTimeout` does for tests: what a benchmark file says always wins.

```tsx
reactBenchmark('mount', () => <Grid rows={1000} />, { timeout: 1 });

compare('scatter', [ours, other], { sampleSize: 100 });
```

### Choosing what alarms

`render` and `bench:paint` alarm once a change is confidently 5% worse. A `reactBenchmark()` can set
its own band for both with `alarm`: a lower one for a benchmark that matters more, a higher one for
one that matters less, or `false` for one that never alarms. `{}` keeps the band it would have had,
and `{ error: 0 }` alarms on any confirmed change for the worse, however small.
Sampling follows the band, so a tighter band also samples longer.

```tsx
reactBenchmark('Data grid scroll', () => <Grid />, scroll, { alarm: { error: 0.03 } });
reactBenchmark('Docs demo mount', () => <Demo />, { alarm: { error: 0.15 } });
reactBenchmark('Experimental', () => <Lab />, { alarm: false });
```

`benchmark()` takes the same per metric, as `alarms`: `{ alarms: { 'json:parse': { error: 0.1 } } }`.
A benchmark's alarm is merged over the metric's, and a `name#id` sub-series follows its base metric.

### The report

The run writes `.benchmark/results/report.json` (or `--out`) and prints it as tables, then exits
with 1 if any benchmark failed, as a test runner would. In CI, `benchmark upload` sends that file
to the dashboard, which renders the pull request comment's Performance section and the
repository's history from it. A separate step, so a failed upload can be retried without measuring
again; run it even when the run step fails (CircleCI's `when: always`), so the comment reports the
failed benchmarks:

```yaml
- run:
    name: Run benchmarks
    command: pnpm -F ./test/benchmark benchmark --baseline "$(cat .benchmark-baseline-sha)"
- run:
    name: Upload the benchmark report
    when: always
    command: pnpm -F ./test/benchmark benchmark upload
```

`benchmark upload [file]` refuses a report measured on another commit than the one CI is building.

Uploads from a tracked branch (`master`, `next`, `v7.x`, …) join that branch's timeline, the history
the dashboard draws. A run against another baseline uploads into its own with `benchmark upload --timeline` (or
`BENCHMARK_TIMELINE`), so it neither overwrites the commit's regular report nor lands in the branch's
history, for example a weekly run against the last release:

```bash
benchmark --baseline "v$(npm view @mui/material version)"
benchmark upload --timeline release
```

- The report holds **raw samples**, round-aligned across variants, plus each metric's kind, format
  and alarm, how each benchmark's sampling went, the builds, and the environment.
- `analyzeRun` from `@mui/internal-benchmark/runReport` draws every conclusion from it: a confidence
  interval on the paired difference per metric, a change (`better`, `worse`, `no change detected`, or
  `unchanged` when every round measured the same), and a severity from the metric's alarm.
- `reactBenchmark()`'s `render` and `bench:paint` alarm once confidently 5% worse, unless the
  benchmark sets its own `alarm`; `render:count` and the per-phase split are informational; every
  other metric brings its own alarm.
- Tables list the baseline before the current build, so a row reads old to new. The pull request
  comment is one line unless something alarmed — the count, improvements past an alarm's band and a
  link — and then tables only the rows that alarmed; the terminal and the dashboard show every
  metric.

### Choosing the baseline

`--baseline` names the build the working tree is compared against: a revision — a SHA, a tag, a
branch, `HEAD~1` — on its own or behind `git:`. It is resolved to an immutable SHA before anything is
cached, and defaults to `HEAD~1`, the parent commit.

Which commit a branch should actually be compared against is `code-infra baseline`'s question: on a
feature branch the fork point, on the base branch the previous commit. On master, then, every commit
is measured against its parent, and the history the dashboard draws is each commit's own paired
change — which commit moved a number reads off the chart rather than out of a noisy trend.

`--baseline none` builds no baseline, for a harness of `compare()`s: those only measure the working
tree, so a second build would go unused. The working tree is still packed and installed like a
consumer's, so the compared cases run against the built library. A case outside a `compare()` fails
in such a run, as it has nothing to be measured against. `git:none` names a revision called `none`.

### Building and installing each side

Both sides are built the same way: packed to tarballs and installed the way a consumer gets them, so
neither resolves the library through a workspace link. Their builds take turns, so two don't outgrow
a CI machine's memory. The benchmark files themselves stay on the current branch and only the built
library changes between refs — so a commit whose public
API differs from today's benchmarks will fail that ref's build, with the error surfaced. Only the
pages of the files the run selected are built, so that takes a change to an API those files import.
To keep a pull request's run working through one, keep the old API for a commit, or accept the failed
run. A run whose pages don't build still writes its report, with every selected file failed and the
build error as the reason, so the pull request comment says why.

Packed builds are cached by commit SHA under `.benchmark/packed/`, so repeating a comparison against
the same commit skips the rebuild; the working tree is never cached. In CI, cache that directory
keyed on the baseline SHA, and check out with full history so a fork point can be resolved.

A run pins the packed build in the repository's own `pnpm-workspace.yaml`, installs it there, and
resolution is then ordinary. The repository is put
back, and reinstalled, when the run ends — including when it fails, and at the start of the next run
if one was killed outright. Two things follow from it. A tracked file names tarballs under
`.benchmark/` until the run ends, so do not commit while one is in flight. And the pins are global to
the workspace for that time, because pnpm scopes an override by parent package name and a harness has
none — so nothing else should build against the same checkout meanwhile.

### Choosing what runs, and how it prints

Named as in Vitest: positional arguments keep the benchmark files whose path contains one of them,
and `-t` / `--testNamePattern` the benchmarks whose name matches a regular expression.

```bash
benchmark grid -t "scroll$" --sample-size 20 --timeout 0
```

`--reporter json` prints the run's analysis to stdout as JSON — per benchmark and metric, each
variant's median and each comparison's interval, verdict and severity, plus the regressions and how
long it all took — with everything else a run prints sent to stderr. `summarizeRun` from
`@mui/internal-benchmark/runReport` produces the same from a report. `NO_COLOR` turns color off.

`--profile` runs the same way, for 5 rounds unless `--sample-size` says otherwise, and also records a
performance trace around each sample, saved under `.benchmark/traces/` to open in DevTools'
Performance panel. A "Benchmark" track there marks the garbage collection that precedes the case's
run (`collect`) and the run itself (`run`). Tracing slows the code it records, so the report it
writes is only indicative.

Chromium runs headless with a fixed set of flags. On macOS it renders on the GPU, through
`--use-angle=metal`; elsewhere it draws WebGL and rasterizes in software, as CI machines have no GPU.
The two can differ by an order of magnitude or more for WebGL and paint, so numbers only compare
with runs on the same machine and flags. `--launch-args` adds a flag, and can be repeated: a
`--use-angle` of your own, such as `--launch-args=--use-angle=swiftshader`, replaces the macOS
default. Both builds share the browser, so a comparison stays fair either way, and the report
records the flags. A `--js-flags` value joins the
built-in one rather than replacing it, which would drop the `--expose-gc` the forced GC needs.

`benchmark --help` lists the remaining options.

## API

- `benchmark` — define a benchmark test case
- `@mui/internal-benchmark/vitePlugin` — `benchmarkPlugin()`, the harness's vite plugin for the `benchmark` CLI
- `@mui/internal-benchmark/runReport` — the report schema of the `benchmark` CLI, and `analyzeRun`
- `ElementTiming` — invisible marker component for paint timing (renders a `<span>` tracked by the Element Timing API)
- `ScalarMetric` — record a continuous custom measurement (with a `console.time`-style timing helper)
- `DiscreteMetric` — record a discrete custom count
- `mainThreadTime` / `mainThreadTimeEnd` (`@mui/internal-benchmark/page`) — main-thread task time between them (see [Measuring the main thread](#measuring-the-main-thread))
- `createBenchmarkVitestConfig` — create a Vitest config with browser benchmarking defaults
- `BenchmarkReporter` — Vitest reporter that collects and outputs benchmark results
