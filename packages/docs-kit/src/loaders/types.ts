import { isPending } from '../core/waitForInput.js';
import { getTypesPath } from '../reference/paths.js';
import { readSnapshot } from '../reference/readSnapshot.js';
import { createLoader } from './createLoader.js';

const typesLoader = createLoader((loader, config) => {
  const query = new URLSearchParams(loader.resourceQuery);
  const input = getTypesPath(config.generatedDir, query.get('types') ?? '');

  if (isPending(input)) {
    loader.addMissingDependency(input);

    return 'export default null;';
  }

  loader.addDependency(input);
  const { parts } = readSnapshot(input);

  return `export default ${JSON.stringify({ parts })};`;
});

export { typesLoader as default, typesLoader as 'module.exports' };
