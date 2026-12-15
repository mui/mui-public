import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/*',
      'apps/*',
      '.github/workflows/scripts',
      '.github/flake-fix',
      '.github/ci',
      '.github/auditor-shepherd',
      '.github/renovate-fix',
    ],
  },
});
