import { isPending } from '../generation/waitForInput.js';
import { getTypesPath } from '../reference/snapshotKeys.js';
import { readSnapshot } from '../reference/readSnapshot.js';
import { createLoader } from './createLoader.js';

const apiReferenceLoader = createLoader((loader, config) => {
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

export { apiReferenceLoader as default, apiReferenceLoader as 'module.exports' };
