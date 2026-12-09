import { afterEach, describe, expect, it, vi } from 'vitest';
import { reactProfilingConfig, resolveReactProfiling } from './reactProfiling';

describe('resolveReactProfiling', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('defaults to the profiling build', () => {
    vi.stubEnv('BENCHMARK_REACT_PROFILING', undefined);
    expect(resolveReactProfiling()).toBe(true);
  });

  it('reads BENCHMARK_REACT_PROFILING', () => {
    vi.stubEnv('BENCHMARK_REACT_PROFILING', 'false');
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
