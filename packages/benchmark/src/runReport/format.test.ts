import { describe, expect, it } from 'vitest';
import { analyzeRun, compareSamples } from './analyzeRun';
import {
  benchmarkTable,
  changeTone,
  formatDuration,
  formatPrecisionDetail,
  precisionTone,
  formatRounds,
  formatRunPrecision,
  formatRunSummary,
  runReportFootnote,
} from './format';
import type { BenchmarkRunReport, RunBenchmark } from './schema';

function reportOf(benchmarks: RunBenchmark[]): BenchmarkRunReport {
  return {
    version: 2,
    generatedAt: '2026-01-01T00:00:00.000Z',
    head: { sha: 'abc' },
    environment: { browser: 'Chromium', platform: 'linux', arch: 'x64', launchArgs: [] },
    builds: { current: { label: 'working tree' }, baseline: { sha: 'def', label: 'HEAD~1' } },
    metrics: { render: { kind: 'scalar', alarm: {} } },
    benchmarks,
  };
}

function benchmarkOf(name: string): RunBenchmark {
  return {
    name,
    file: `${name}.bench.tsx`,
    kind: 'baseline',
    variants: ['current', 'baseline'],
    samples: { current: { render: [1, 3, 2, 4] }, baseline: { render: [2, 2, 2, 2] } },
  };
}

/** A `compare()` of the given cases, the first of them the reference. */
function compareOf(samples: Record<string, Record<string, number[]>>): RunBenchmark {
  return {
    name: 'libs',
    file: 'libs.bench.tsx',
    kind: 'compare',
    variants: Object.keys(samples),
    samples,
  };
}

describe('benchmarkTable', () => {
  it('puts the baseline before the current build, so a row reads old to new', () => {
    const [analysis] = analyzeRun(reportOf([benchmarkOf('a')]));
    const { columns, rows } = benchmarkTable(analysis);

    expect(columns.map((column) => column.header)).toEqual([
      'Metric',
      'baseline',
      'current',
      'Δ vs baseline',
    ]);
    expect(rows[0].cells.slice(1, 3)).toEqual(['2', '2.5']);
  });

  it('keeps compared cases in the order given, each metric as a ratio of the reference', () => {
    const report = reportOf([
      compareOf({
        ours: { render: [2, 2.2, 1.8, 2], paint: [5, 5, 5, 5] },
        slow: { render: [4, 4.4, 3.6, 4], paint: [5, 5, 5, 5] },
        fast: { render: [1, 1.1, 0.9, 1], paint: [5, 5, 5, 5] },
      }),
    ]);
    report.metrics.render = { kind: 'scalar', format: { style: 'unit', unit: 'millisecond' } };
    const [analysis] = analyzeRun(report);
    const { columns, rows } = benchmarkTable(analysis);

    expect(columns.map((column) => column.header)).toEqual([
      'Case',
      'render',
      'vs reference',
      'paint',
      'vs reference',
    ]);
    expect(rows.map((row) => row.cells.slice(0, 3))).toEqual([
      ['ours (reference)', '2 ms', ''],
      ['slow', '4 ms', '2× slower ±0.0%'],
      ['fast', '1 ms', '2× faster ±0.0%'],
    ]);
    expect(rows.map((row) => row.cells.slice(3))).toEqual([
      ['5', ''],
      ['5', 'unchanged'],
      ['5', 'unchanged'],
    ]);
    // The reference has nothing to color its comparison cells by.
    expect(rows[0].comparisons).toEqual([undefined, undefined]);
    expect(rows[2].comparisons.map((comparison) => comparison?.subject)).toEqual(['fast', 'fast']);
  });

  it('reads a ratio far below 1× without going past 0', () => {
    // Next to nothing against a reference with a spike: the paired interval of the difference
    // spreads past -100%, the ratio's can't.
    const [analysis] = analyzeRun(
      reportOf([
        compareOf({
          ours: { render: [3, 3, 3, 9, 3, 3] },
          canvas: { render: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1] },
        }),
      ]),
    );
    const [comparison] = analysis.metrics[0].comparisons;

    const { rows } = benchmarkTable(analysis);

    // The difference's interval spans 0; the ratio's rules out 1×, and the cell reads and colors as it.
    expect(comparison.change).toBe('undetected');
    expect(comparison.relative.low).toBeLessThan(-100);
    expect(rows[1].cells[2]).toMatch(/^3\d(\.\d)?× lower ±\d+\.\d%$/);
    expect(changeTone(rows[1].comparisons[0]!)).toBe('success');
  });

  it('says so when the ratio could be 1×', () => {
    const [analysis] = analyzeRun(
      reportOf([compareOf({ ours: { render: [1, 3, 1, 3] }, theirs: { render: [3, 1, 3, 1] } })]),
    );

    expect(benchmarkTable(analysis).rows[1].cells[2]).toMatch(/^no difference detected ±/);
  });

  it("adds each compared case's precision when asked", () => {
    const [analysis] = analyzeRun(
      reportOf([
        compareOf({ ours: { render: [2, 2.2, 1.8, 2] }, theirs: { render: [1, 1.2, 0.9, 1] } }),
      ]),
    );
    const { columns, rows } = benchmarkTable(analysis, { precision: true });

    expect(columns.map((column) => column.header)).toEqual(['Case', 'render', 'vs reference', '±']);
    expect(rows[0].cells.at(-1)).toBe('');
    // The column holds the precision the ratio's cell ends with.
    expect(rows[1].cells[3]).toMatch(/^±\d+\.\d%$/);
    expect(rows[1].cells[2].endsWith(rows[1].cells[3])).toBe(true);
  });

  it('takes no ratio of a round that measured 0', () => {
    const [analysis] = analyzeRun(
      reportOf([
        compareOf({ ours: { render: [0, 1, 1, 1] }, theirs: { render: [1, 1.1, 0.9, 1] } }),
      ]),
    );

    expect(benchmarkTable(analysis, { precision: true }).rows[1].cells.slice(2)).toEqual([
      '—',
      '—',
    ]);
  });

  it('shows an unchanged comparison without an interval', () => {
    const [analysis] = analyzeRun(
      reportOf([
        {
          ...benchmarkOf('a'),
          samples: { current: { render: [2, 2] }, baseline: { render: [2, 2] } },
        },
      ]),
    );

    expect(benchmarkTable(analysis).rows[0].cells.at(-1)).toBe('unchanged');
  });
});

describe('formatDuration', () => {
  it('reads at a glance from milliseconds to hours', () => {
    expect(formatDuration(850)).toBe('850ms');
    expect(formatDuration(42_000)).toBe('42s');
    expect(formatDuration(185_000)).toBe('3m 05s');
    expect(formatDuration(3_720_000)).toBe('1h 02m');
  });
});

describe('formatRounds', () => {
  it('says how long a benchmark took next to its rounds', () => {
    expect(formatRounds({ ...benchmarkOf('a'), durationMs: 72_000 })).toBe('4 rounds · 1m 12s');
  });

  it('says when sampling timed out, unless the caller shows that itself', () => {
    const benchmark = { ...benchmarkOf('a'), sampling: { sampleSize: 4, timedOut: true } };
    expect(formatRounds(benchmark)).toBe('4 rounds · timed out');
    expect(formatRounds(benchmark, { timedOut: false })).toBe('4 rounds');
  });
});

describe('formatRunSummary', () => {
  it('states how precise the run was, and ends with how long it took', () => {
    expect(formatRunSummary(analyzeRun(reportOf([benchmarkOf('a')])), [], 845_000)).toMatch(
      /^1 benchmark measured · no regressions · precise to ±\d+\.\d% \(±\d+\.\d% at worst\) · ran 14m 05s$/,
    );
  });
});

describe('formatRunPrecision', () => {
  it('reads as the median and the widest precision, in percent', () => {
    const quiet = {
      ...benchmarkOf('quiet'),
      samples: {
        current: { render: [101, 99, 101, 99] },
        baseline: { render: [100, 100, 100, 100] },
      },
    };
    const noisy = {
      ...benchmarkOf('noisy'),
      samples: {
        current: { render: [110, 90, 110, 90] },
        baseline: { render: [100, 100, 100, 100] },
      },
    };

    expect(formatRunPrecision(analyzeRun(reportOf([quiet, noisy])))).toBe(
      'precise to ±18.5% (±33.7% at worst)',
    );
  });

  it('is null when nothing in the run can alarm', () => {
    const report = reportOf([benchmarkOf('a')]);
    expect(
      formatRunPrecision(analyzeRun({ ...report, metrics: { render: { kind: 'scalar' } } })),
    ).toBe(null);
  });
});

describe('runReportFootnote', () => {
  it('states the level every interval uses', () => {
    expect(runReportFootnote()).toBe(
      'Medians; Δ is the confidence interval of the paired per-round difference (99%).',
    );
  });
});

describe('precision', () => {
  // Per-round differences of 1, -2, 3, 0, 2, -1, 4, 1 on a baseline of 100: a standard deviation
  // of 2, so 2% noise per round, and a 99% half-width of about 2.5% over 8 rounds.
  function analysisWith(alarm: { error?: number }, kind: 'baseline' | 'compare' = 'baseline') {
    const report: BenchmarkRunReport = {
      ...reportOf([
        {
          ...benchmarkOf('a'),
          kind,
          samples: {
            current: { render: [101, 98, 103, 100, 102, 99, 104, 101] },
            baseline: { render: [100, 100, 100, 100, 100, 100, 100, 100] },
          },
        },
      ]),
      metrics: { render: { kind: 'scalar', alarm } },
    };
    const [analysis] = analyzeRun(report);
    return { analysis, comparison: analysis.metrics[0].comparisons[0] };
  }

  it('adds a column of half-widths to the table when asked', () => {
    const { analysis } = analysisWith({ error: 0.05 });
    const { columns, rows } = benchmarkTable(analysis, { precision: true });

    expect(columns.at(-1)).toEqual({ header: 'Precision', kind: 'precision', comparison: 0 });
    expect(rows[0].cells.at(-1)).toBe('±2.5%');
    expect(benchmarkTable(analysis).columns.map((column) => column.kind)).not.toContain(
      'precision',
    );
  });

  it('is an error once it is wider than the error band', () => {
    expect(precisionTone(analysisWith({ error: 0.05 }).comparison)).toBe('none');
    expect(precisionTone(analysisWith({ error: 0.02 }).comparison)).toBe('error');
  });

  it('is never judged without bands, or where no change can raise an alarm', () => {
    expect(precisionTone(analysisWith({}).comparison)).toBe('none');
    expect(precisionTone(analysisWith({ error: 0.01 }, 'compare').comparison)).toBe('none');
  });

  it('gives the per-round noise, and the rounds it takes to resolve the error band', () => {
    const { analysis, comparison } = analysisWith({ error: 0.02 });
    expect(formatPrecisionDetail(comparison, analysis.metrics[0].definition)).toBe(
      '±2.0% per round · about 7 rounds resolve ±2%',
    );
  });
});

describe('changeTone', () => {
  // Every round 10 lower than the baseline, on a mean of 100: confidently 10% better.
  const baseline = [90, 110, 95, 105, 100, 120, 80];
  const current = baseline.map((value) => value - 10);
  const toneWith = (alarm: { error?: number } | undefined, compared = false, values = current) =>
    changeTone(
      compareSamples(
        { name: 'current', values },
        { name: 'baseline', values: baseline },
        { kind: 'scalar', alarm },
        compared ? { alarm: null } : {},
      ),
    );

  it('colors an improvement on an alarmed metric fully only past its band', () => {
    expect(toneWith({ error: 0.05 })).toBe('success');
    expect(toneWith({ error: 0.2 })).toBe('faintSuccess');
  });

  it('leaves no change uncolored', () => {
    expect(toneWith({ error: 0.05 }, false, baseline)).toBe('none');
  });

  it("colors any confirmed improvement between a compare()'s variants", () => {
    expect(toneWith(undefined, true)).toBe('success');
  });
});
