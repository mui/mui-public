import path from 'node:path';
import { highlightCode } from '../codeBlock/highlightCode.js';
import { collectDemo } from '../demo/collectDemo.js';
import { createLoader } from './createLoader.js';

const demoSourceLoader = createLoader(async (loader, config, source) => {
  const query = new URLSearchParams(loader.resourceQuery);
  const variant = query.get('demo') ?? '';
  const resolve = loader.getResolve({});

  const demo = await collectDemo(loader.resourcePath, config, {
    source,
    getMetadata: config.variants?.[variant]?.getMetadata,
    resolve: (importer, request) => resolve(path.dirname(importer), request),
    onRead: (input) => loader.addDependency(input),
  });

  if (query.has('eager')) {
    const [first] = demo.files;
    first.html = await highlightCode(first);
  }

  return `export default ${JSON.stringify(demo)};`;
});

export { demoSourceLoader as default, demoSourceLoader as 'module.exports' };
