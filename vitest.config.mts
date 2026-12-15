import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/*',
      'apps/*',
      '.github/workflows/scripts',
      '.github/flake-fix',
      { test: { name: 'renovate-triage', include: ['test/ci-logs.test.mjs'] } },
    ],
  },
});
