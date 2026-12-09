import { afterEach, describe, expect, it } from 'vitest';
import { reactProfilingConfig, resolveReactProfiling } from './reactProfiling';

describe('resolveReactProfiling', () => {
  const previous = process.env.BENCHMARK_REACT_PROFILING;
  afterEach(() => {
    if (previous === undefined) {
      delete process.env.BENCHMARK_REACT_PROFILING;
    } else {
      process.env.BENCHMARK_REACT_PROFILING = previous;
    }
  });

  it('defaults to the profiling build', () => {
    delete process.env.BENCHMARK_REACT_PROFILING;
    expect(resolveReactProfiling()).toBe(true);
  });

  it('reads BENCHMARK_REACT_PROFILING', () => {
    process.env.BENCHMARK_REACT_PROFILING = 'false';
    expect(resolveReactProfiling()).toBe(false);
  });
});

describe('reactProfilingConfig', () => {
  it('aliases react-dom/client to the profiling build when profiling', () => {
    expect(reactProfilingConfig(true)).toEqual({
      alias: [{ find: 'react-dom/client', replacement: 'react-dom/profiling' }],
      define: { 'process.env.BENCHMARK_REACT_PROFILING': '"true"' },
    });
  });

  it('leaves react-dom/client alone for the production build', () => {
    expect(reactProfilingConfig(false)).toEqual({
      alias: [],
      define: { 'process.env.BENCHMARK_REACT_PROFILING': '"false"' },
    });
  });
});
