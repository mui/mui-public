import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isPending } from '../generation/isPending.js';
import { generateSearch } from '../search/generateSearch.js';
import { createLoader } from './createLoader.js';

async function readSearch(input: string) {
  try {
    return await readFile(input, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw new Error(`Missing ${input}. Run "docs-kit generate".`);
    }

    throw error;
  }
}

const searchLoader = createLoader(async (loader, config) => {
  const input = path.join(config.generatedDir, 'search.json');

  if (!isPending(input)) {
    loader.addDependency(input);

    return `export default ${await readSearch(input)};`;
  }

  loader.addMissingDependency(input);

  for (const { file } of config.pages ?? []) {
    if (file) {
      loader.addDependency(path.resolve(config.root, file));
    }
  }

  const pages = await generateSearch({ ...config, scope: 'pages' });

  return `export default ${JSON.stringify(pages)};`;
});

export { searchLoader as default, searchLoader as 'module.exports' };
