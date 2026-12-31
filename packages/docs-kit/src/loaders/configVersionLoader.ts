/** Returns pages unchanged. Its options make Turbopack compile them again after a config edit. */
function configVersionLoader(source: string) {
  return source;
}

export { configVersionLoader as default, configVersionLoader as 'module.exports' };
