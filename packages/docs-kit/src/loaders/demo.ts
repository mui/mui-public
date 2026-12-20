import path from 'node:path';
import { highlight } from '../code/highlight.js';
import { collectDemo } from '../demo/collectDemo.js';
import { createLoader } from './createLoader.js';

const demoLoader = createLoader(async (loader, config, source) => {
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
    first.html = await highlight(first);
  }

  return `export default ${JSON.stringify(demo)};`;
});

export { demoLoader as default, demoLoader as 'module.exports' };
