/**
 * Returns a code fence that can't be closed by a backtick run inside `text`.
 * @param {string} text
 */
function getFence(text) {
  let fence = '```';
  while (text.includes(fence)) {
    fence += '`';
  }
  return fence;
}

/**
 * @typedef {Object} ErrorCodesToMarkdownOptions
 * @property {(code: number, message: string) => string} [formatError] Formats each message the way
 * the error formatter prints it in development, e.g. `MUI error #3: …`, so a search for the error
 * line, up to its first runtime value, finds its section. Defaults to the bare message.
 */

/**
 * Renders an error code map, as written by `code-infra extract-error-codes`, as markdown for the
 * bundled docs: one section per code. The heading of each section is the bare code, so
 * `errors.md#3` links to code 3.
 * @param {Record<string, string>} errorCodes The map of code to message, e.g. `{ "1": "Expected a ref." }`.
 * @param {ErrorCodesToMarkdownOptions} [options]
 * @returns {string}
 */
export function errorCodesToMarkdown(
  errorCodes,
  { formatError = (code, message) => message } = {},
) {
  const entries = Object.entries(errorCodes);
  for (const [code, message] of entries) {
    if (!/^[1-9]\d*$/.test(code) || typeof message !== 'string') {
      throw new Error(
        `Invalid error code entry ${JSON.stringify(code)}: expected a positive integer code with a string message.`,
      );
    }
  }

  const sections = entries
    .sort(([codeA], [codeB]) => Number(codeA) - Number(codeB))
    .map(([code, message]) => {
      const text = formatError(Number(code), message);
      const fence = getFence(text);
      return `## ${code}\n\n${fence}text\n${text}\n${fence}\n`;
    });

  return [
    '# Error codes',
    '',
    'Production builds replace error messages with an error code to keep bundles small.',
    'Each section below holds the full message for one code.',
    'A `%s` in a message stands for a value that is only known at runtime.',
    '',
    ...sections,
  ].join('\n');
}
