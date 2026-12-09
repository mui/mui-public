import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveBooleanSetting } from './booleanSetting';

const NAME = 'BENCHMARK_TEST_SETTING';

describe('resolveBooleanSetting', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('falls back when the variable is unset or empty', () => {
    vi.stubEnv(NAME, undefined);
    expect(resolveBooleanSetting(NAME, undefined, true, '')).toBe(true);
    vi.stubEnv(NAME, '');
    expect(resolveBooleanSetting(NAME, undefined, false, '')).toBe(false);
  });

  it.each([
    ['true', true],
    ['1', true],
    ['false', false],
    ['0', false],
  ])('reads %s', (value, expected) => {
    vi.stubEnv(NAME, value);
    expect(resolveBooleanSetting(NAME, undefined, !expected, '')).toBe(expected);
  });

  it('prefers the option over the variable', () => {
    vi.stubEnv(NAME, 'false');
    expect(resolveBooleanSetting(NAME, true, false, '')).toBe(true);
  });

  it.each(['yes', 'constructor', 'toString'])('rejects "%s", saying what it would do', (value) => {
    vi.stubEnv(NAME, value);
    expect(() => resolveBooleanSetting(NAME, undefined, true, 'Something would go wrong.')).toThrow(
      `Unknown ${NAME} value "${value}". Something would go wrong.`,
    );
  });
});
