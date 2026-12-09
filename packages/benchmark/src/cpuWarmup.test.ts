import { afterEach, describe, expect, it, vi } from 'vitest';
import { cpuWarmupDefine, resolveCpuWarmup } from './cpuWarmup';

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

describe('cpuWarmupDefine', () => {
  // The pages read this key as the string "true".
  it('defines BENCHMARK_CPU_WARMUP for the pages', () => {
    expect(cpuWarmupDefine(true)).toEqual({ 'process.env.BENCHMARK_CPU_WARMUP': '"true"' });
    expect(cpuWarmupDefine(false)).toEqual({ 'process.env.BENCHMARK_CPU_WARMUP': '"false"' });
  });
});
