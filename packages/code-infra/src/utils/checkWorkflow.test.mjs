import { describe, expect, it } from 'vitest';
import { checkWorkflow } from './checkWorkflow.mjs';

const NODE_RANGE = '>=22.23.5';
const PNPM_VERSION = '12.26.0';
const SHA = '3d3c42e5aac5ba805825da76410c181273ba90b1';

/** @param {string} source */
function check(source) {
  return checkWorkflow(source, {
    nodeRange: NODE_RANGE,
    pnpmVersion: PNPM_VERSION,
    unreleasedActionPrefixes: ['mui/mui-public/.github/actions/'],
  });
}

describe('workflow conventions', () => {
  it.each([
    `uses: actions/checkout@${SHA} # v7.0.1`,
    'uses: ./local/action',
    `uses: mui/mui-public/.github/actions/test@${SHA} # master`,
    `uses: docker://image@sha256:${SHA}${SHA.slice(0, 24)}`,
    'node-version: 22.23.5',
    'node-version: 26.13.1',
    // eslint-disable-next-line no-template-curly-in-string -- This is a GitHub Actions expression.
    'node-version: ${{ inputs.node-version }}',
    `uses: pnpm/action-setup@${SHA} # v6.1.1`,
    `uses: pnpm/action-setup@${SHA} # v6.1.1\nwith:\n  version: '${PNPM_VERSION}'`,
  ])('accepts %s', (source) => {
    expect(check(source)).toEqual([]);
  });

  it.each([
    ['uses: actions/checkout@v7', ['40-character commit SHA', 'full release tag']],
    [`uses: actions/checkout@${SHA} # v7`, ['full release tag']],
    [`uses: actions/checkout@${SHA} # master`, ['full release tag']],
    ['uses: docker://image:latest', ['@sha256:']],
    ['node-version: 22.23.3', ['Use Node.js 22.23.5']],
    [`uses: pnpm/action-setup@${SHA} # v6.1.1\nwith:\n  version: 9`, [`Use pnpm ${PNPM_VERSION}`]],
  ])('reports replacements for %s', (source, messages) => {
    const errors = check(source);

    expect(errors).toHaveLength(messages.length);
    messages.forEach((message, index) => {
      expect(errors[index]).toContain(message);
    });
  });

  it('rejects malformed YAML', () => {
    expect(check('jobs: [')).not.toEqual([]);
  });
});

it('requires release tags for every repository by default', () => {
  expect(
    checkWorkflow(`uses: mui/mui-public/.github/actions/test@${SHA} # master`, {
      nodeRange: NODE_RANGE,
      pnpmVersion: PNPM_VERSION,
    }),
  ).toEqual([expect.stringContaining('full release tag')]);
});
