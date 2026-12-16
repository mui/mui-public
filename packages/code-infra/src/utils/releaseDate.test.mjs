import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { getReleaseDate } from './releaseDate.mjs';

beforeEach(() => {
  vi.stubEnv('TZ', 'Asia/Kolkata');
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  ['the first millisecond', '2026-12-16T00:00:00.000+05:30'],
  ['early morning, still the previous day in UTC', '2026-12-16T01:30:00.000+05:30'],
  ['the last millisecond', '2026-12-16T23:59:59.999+05:30'],
])('returns local midnight at %s of the day', (_name, now) => {
  vi.setSystemTime(now);

  // 2026-12-15T18:30:00.000Z
  expect(getReleaseDate()).toBe('1797359400000');
});
