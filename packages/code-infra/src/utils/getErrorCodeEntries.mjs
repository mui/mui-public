/**
 * @param {Record<string, string>} errorCodes
 */
export function getErrorCodeEntries(errorCodes) {
  if (errorCodes === null || typeof errorCodes !== 'object' || Array.isArray(errorCodes)) {
    throw new Error('Expected an object mapping codes to string messages.');
  }

  const entries = Object.entries(errorCodes);
  for (const [code, message] of entries) {
    if (typeof message !== 'string') {
      throw new Error(
        `Invalid error code entry ${JSON.stringify(code)}: expected a string message.`,
      );
    }
  }

  return entries;
}
