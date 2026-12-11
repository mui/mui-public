/**
 * Returns a code fence that can't be closed by a backtick run inside `text`.
 * @param {string} text
 */
function getFence(text) {
  const longestRun = Math.max(0, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length));
  return '`'.repeat(Math.max(3, longestRun + 1));
}

/**
 * Renders an error code map, as written by `code-infra extract-error-codes`, as markdown for the
 * bundled docs: one section per code. The heading of each section is the bare code, so
 * `errors.md#3` links to code 3.
 * @param {Record<string, string>} errorCodes The map of code to message, e.g. `{ "1": "MUI: …" }`.
 * @returns {string}
 */
export function errorCodesToMarkdown(errorCodes) {
  const entries = Object.entries(errorCodes).map(([code, message]) => {
    if (!/^[1-9]\d*$/.test(code) || typeof message !== 'string') {
      throw new Error(
        `Invalid error code entry ${JSON.stringify(code)}: expected a positive integer code with a string message.`,
      );
    }
    return /** @type {const} */ ([Number(code), message]);
  });
  entries.sort(([codeA], [codeB]) => codeA - codeB);

  const sections = entries.map(([code, message]) => {
    const fence = getFence(message);
    return `## ${code}\n\n${fence}text\n${message}\n${fence}\n`;
  });

  return [
    '# Error codes\n',
    'Production builds replace error messages with an error code to keep bundles small.',
    'Each section below holds the full message for one code.',
    'A `%s` in a message stands for a value that is only known at runtime: the error URL passes these values as `args[]` parameters, in order.\n',
    ...sections,
  ].join('\n');
}
