import { describe, expect, it } from 'vitest';
import { summarizeRun } from './summary';
import type { BenchmarkRunReport } from './schema';

const report: BenchmarkRunReport = {
  version: 2,
  generatedAt: '2026-01-01T00:00:00.000Z',
  durationMs: 845_000,
  head: { sha: 'abc' },
  environment: { browser: 'Chromium', platform: 'linux', arch: 'x64', launchArgs: [] },
  builds: { current: { label: 'working tree' }, baseline: { sha: 'def', label: 'HEAD~1' } },
  metrics: { render: { kind: 'scalar', alarm: {} } },
  benchmarks: [
    {
      name: 'Grid scroll',
      file: 'grid.bench.tsx',
      kind: 'baseline',
      variants: ['current', 'baseline'],
      samples: {
        current: { render: [22, 24, 23, 25] },
        baseline: { render: [20, 22, 21, 23] },
      },
      sampling: { sampleSize: 4, timedOut: false },
      durationMs: 72_000,
    },
    {
      name: 'Chart zoom',
      file: 'chart.bench.tsx',
      kind: 'baseline',
      variants: ['current', 'baseline'],
      error: 'Render failed',
    },
  ],
};

describe('summarizeRun', () => {
  it('states the verdicts, without the samples behind them', () => {
    const summary = summarizeRun(report);

    expect(summary.durationMs).toBe(845_000);
    expect(summary.regressions).toEqual([
      expect.objectContaining({ benchmark: 'Grid scroll', metric: 'render' }),
    ]);
    const [grid, chart] = summary.benchmarks;
    expect(grid).toMatchObject({
      name: 'Grid scroll',
      rounds: 4,
      timedOut: false,
      durationMs: 72_000,
    });
    expect(grid.metrics).toEqual([
      {
        metric: 'render',
        medians: { current: 23.5, baseline: 21.5 },
        comparisons: [
          expect.objectContaining({ subject: 'current', against: 'baseline', change: 'worse' }),
        ],
      },
    ]);
    expect(chart).toMatchObject({ name: 'Chart zoom', error: 'Render failed', metrics: [] });
    expect(JSON.stringify(summary)).not.toContain('"samples"');
  });

  it("compares each of a compare()'s cases with the reference, in the order given", () => {
    const summary = summarizeRun({
      ...report,
      benchmarks: [
        {
          name: 'Libraries',
          file: 'libs.bench.tsx',
          kind: 'compare',
          variants: ['ours', 'slow', 'fast'],
          samples: {
            ours: { render: [2, 2.2, 1.8, 2] },
            slow: { render: [4, 4.4, 3.6, 4] },
            fast: { render: [1, 1.1, 0.9, 1] },
          },
        },
      ],
    });

    expect(summary.benchmarks[0].metrics[0].comparisons).toEqual([
      expect.objectContaining({
        subject: 'slow',
        against: 'ours',
        change: 'worse',
        ratio: { value: 2, precision: 0, change: 'worse' },
      }),
      expect.objectContaining({
        subject: 'fast',
        against: 'ours',
        change: 'better',
        ratio: { value: 0.5, precision: 0, change: 'better' },
      }),
    ]);
    expect(summary.benchmarks[0]).not.toHaveProperty('ranking');
  });
});
