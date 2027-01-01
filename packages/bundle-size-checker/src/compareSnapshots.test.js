import { describe, it, expect } from 'vitest';
import { compareSnapshots, formatComparison } from './compareSnapshots.js';

const limits = { minSaving: 100, maxGrowth: 0.1 };

/**
 * @param {Record<string, number>} gzipSizes
 */
function snapshot(gzipSizes) {
  return Object.fromEntries(
    Object.entries(gzipSizes).map(([id, gzip]) => [id, { parsed: gzip * 3, gzip }]),
  );
}

describe('compareSnapshots', () => {
  it('passes a saving of exactly the minimum', () => {
    const result = compareSnapshots(snapshot({ a: 1000 }), snapshot({ a: 900 }), limits);
    expect(result).toMatchObject({ passed: true, saving: 100, problems: [] });
  });

  it('fails a saving below the minimum', () => {
    const result = compareSnapshots(snapshot({ a: 1000 }), snapshot({ a: 901 }), limits);
    expect(result).toMatchObject({ passed: false, saving: 99 });
  });

  it('does not add up savings across entries, which share modules', () => {
    const base = snapshot({ a: 1000, b: 1000 });
    const result = compareSnapshots(base, snapshot({ a: 940, b: 940 }), limits);
    expect(result).toMatchObject({ passed: false, saving: 60 });
  });

  it('allows growth up to the given share of the saving and no more', () => {
    const base = snapshot({ a: 1000, b: 1000 });
    expect(compareSnapshots(base, snapshot({ a: 800, b: 1020 }), limits).passed).toBe(true);
    const result = compareSnapshots(base, snapshot({ a: 800, b: 1021 }), limits);
    expect(result.passed).toBe(false);
    expect(result.problems).toEqual([expect.stringContaining('b grows by 21 B')]);
  });

  it('fails when nothing changed', () => {
    const base = snapshot({ a: 1000 });
    expect(compareSnapshots(base, base, limits)).toMatchObject({ passed: false, changes: [] });
  });

  it('fails when entries appear or disappear, without counting them as savings', () => {
    const base = snapshot({ a: 1000, gone: 5000 });
    const result = compareSnapshots(base, snapshot({ a: 800, lazy: 10 }), limits);
    expect(result.passed).toBe(false);
    expect(result.saving).toBe(200);
    expect(result.problems).toEqual([
      expect.stringContaining('lazy is only in the head'),
      expect.stringContaining('gone is only in the base'),
    ]);
  });

  it('ignores the snapshot metadata', () => {
    const base = { ...snapshot({ a: 1000 }), _metadata: { trackedBundles: ['a'] } };
    const head = snapshot({ a: 800 });
    // @ts-expect-error The snapshot type does not cover the metadata the CLI writes.
    expect(compareSnapshots(base, head, limits).passed).toBe(true);
  });
});

describe('formatComparison', () => {
  it('lists the changes with a verdict', () => {
    const base = snapshot({ a: 1000, b: 1000, same: 5 });
    const comparison = compareSnapshots(base, snapshot({ a: 800, b: 1001, same: 5 }), limits);
    expect(formatComparison(comparison)).toBe(
      [
        '| Entry point | Before (gzip) | After (gzip) | Change |',
        '| :- | -: | -: | -: |',
        '| a | 1000 B | 800 B | -200 B |',
        '| b | 1000 B | 1001 B | +1 B |',
        '',
        'Passed the size check.',
      ].join('\n'),
    );
  });

  it('keeps growth visible when it leaves rows out', () => {
    const base = snapshot({ a: 1000, b: 1000, c: 1000 });
    const comparison = compareSnapshots(base, snapshot({ a: 700, b: 800, c: 1001 }), limits);
    const output = formatComparison(comparison, 2);
    expect(output).toContain('| a |');
    expect(output).toContain('| c |');
    expect(output).not.toContain('| b |');
    expect(output).toContain('1 more changed entry points not shown.');
  });
});
