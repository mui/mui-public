import { describe, expect, it } from 'vitest';

import { errorCodesToMarkdown } from '@mui/internal-code-infra/error-codes';

describe('errorCodesToMarkdown', () => {
  it('writes one section per code, in numeric order, with the message verbatim', () => {
    const markdown = errorCodesToMarkdown({
      10: 'MUI: The `value` prop must be an array.',
      2: 'MUI: Unsupported `%s` color.\nWe support the following formats: #nnn, rgb().',
      1: 'Base UI: Use ```fenced``` code.',
    });

    expect(markdown).toBe(
      [
        '# Error codes',
        '',
        'Production builds replace error messages with an error code to keep bundles small.',
        'Each section below holds the full message for one code.',
        'A `%s` in a message stands for a value that is only known at runtime.',
        '',
        '## 1',
        '',
        '````text',
        'Base UI: Use ```fenced``` code.',
        '````',
        '',
        '## 2',
        '',
        '```text',
        'MUI: Unsupported `%s` color.',
        'We support the following formats: #nnn, rgb().',
        '```',
        '',
        '## 10',
        '',
        '```text',
        'MUI: The `value` prop must be an array.',
        '```',
        '',
      ].join('\n'),
    );
  });

  it('formats each message with formatError', () => {
    const markdown = errorCodesToMarkdown(
      { 3: 'Unsupported `%s` color.' },
      { formatError: (code, message) => `MUI error #${code}: ${message}` },
    );

    expect(markdown).toBe(
      [
        '# Error codes',
        '',
        'Production builds replace error messages with an error code to keep bundles small.',
        'Each section below holds the full message for one code.',
        'A `%s` in a message stands for a value that is only known at runtime.',
        '',
        '## 3',
        '',
        '```text',
        'MUI error #3: Unsupported `%s` color.',
        '```',
        '',
      ].join('\n'),
    );
  });

  it('rejects a map with a code that is not a positive integer', () => {
    expect(() => errorCodesToMarkdown({ abc: 'MUI: Oops.' })).toThrow(
      'Invalid error code entry "abc"',
    );
  });
});
