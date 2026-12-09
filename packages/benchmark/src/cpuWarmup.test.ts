import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveCpuWarmup } from './cpuWarmup';

describe('resolveCpuWarmup', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reads BENCHMARK_CPU_WARMUP', () => {
    vi.stubEnv('BENCHMARK_CPU_WARMUP', '1');
    expect(resolveCpuWarmup()).toBe(true);
    vi.stubEnv('BENCHMARK_CPU_WARMUP', '0');
    expect(resolveCpuWarmup()).toBe(false);
  });
});
