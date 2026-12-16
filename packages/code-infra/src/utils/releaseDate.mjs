/**
 * Returns the value `code-infra build` and `build-new` inline as `process.env.MUI_RELEASE_DATE`.
 * Use it to set the same value in other bundlers.
 * @returns {string} Local midnight today, in milliseconds since the Unix epoch.
 */
export function getReleaseDate() {
  return String(new Date().setHours(0, 0, 0, 0));
}
