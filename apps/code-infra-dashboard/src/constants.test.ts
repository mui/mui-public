import { describe, expect, it } from 'vitest';
import { repositories } from './constants';

function formatXDocPath(filePath: string) {
  const config = repositories.get('mui/mui-x')?.prComment?.netlifyDocs;

  if (typeof config !== 'object' || !config.formatDocPath) {
    throw new Error('mui/mui-x has no doc path formatter');
  }

  return config.formatDocPath(filePath);
}

describe('mui-x formatDocPath', () => {
  it.each([
    ['docs/data/charts/accessibility/accessibility.md', 'x/react-charts/accessibility/'],
    [
      'docs/data/charts/accessibility/demos/keyboard-activation/KeyboardActivation.tsx',
      'x/react-charts/accessibility/',
    ],
    [
      'docs/data/data-grid/filtering/demos/basic-filtering-grid/index.ts',
      'x/react-data-grid/filtering/',
    ],
  ])('should map %s to %s', (filePath, docPath) => {
    expect(formatXDocPath(filePath)).toBe(docPath);
  });
});
