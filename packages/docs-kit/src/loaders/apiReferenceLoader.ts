import { isPending } from '../generation/isPending.js';
import { trackOpened } from '../reference/openedPages.js';
import { getTypesPath, isSingleExport } from '../reference/snapshotKeys.js';
import { readSnapshot } from '../reference/readSnapshot.js';
import { createLoader } from './createLoader.js';

const apiReferenceLoader = createLoader(async (loader, config) => {
  const query = new URLSearchParams(loader.resourceQuery);
  const of = query.get('types') ?? '';
  const input = getTypesPath(config.generatedDir, of);

  if (isPending(input)) {
    loader.addMissingDependency(input);

    return 'export default null;';
  }

  loader.addDependency(input);
  const { parts, additionalTypes } = readSnapshot(input);

  if (isSingleExport(Object.keys(parts))) {
    const [part] = Object.values(parts);
    part.additionalTypes.push(...additionalTypes);
  }

  const data = JSON.stringify(parts);

  if (process.env.NODE_ENV !== 'production') {
    return trackOpened(config.generatedDir, of, data);
  }

  return `export default {"parts":${data}};`;
});

export { apiReferenceLoader as default, apiReferenceLoader as 'module.exports' };
