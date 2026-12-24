import { isPending } from '../generation/isPending.js';
import { markOpened } from '../reference/openedPages.js';
import { getTypesPath, isSingleExport } from '../reference/snapshotKeys.js';
import { readSnapshot } from '../reference/readSnapshot.js';
import { createLoader } from './createLoader.js';

const apiReferenceLoader = createLoader(async (loader, config) => {
  const query = new URLSearchParams(loader.resourceQuery);
  const of = query.get('types') ?? '';
  const input = getTypesPath(config.generatedDir, of);

  const session = process.env.DOCS_KIT_PENDING;

  if (session) {
    await markOpened(config.generatedDir, of, session);
  }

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

  return `export default ${JSON.stringify({ parts })};`;
});

export { apiReferenceLoader as default, apiReferenceLoader as 'module.exports' };
