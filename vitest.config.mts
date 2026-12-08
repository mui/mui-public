import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/*',
      'apps/*',
      '.github/workflows/scripts',
      '.github/flake-fix',
      {
        test: { name: 'renovate-triage', include: ['skills/mui-renovate-triage/test/*.test.mjs'] },
      },
    ],
  },
});
