import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compile } from '@mdx-js/mdx';
import remarkGfm from 'remark-gfm';
import { CONFIG_FILE, normalizeConfig } from '../core/config.js';
import type { DocsConfig } from '../core/config.js';
import { isPending } from '../core/waitForInput.js';
import { remarkDocs, rehypeTypeLinks } from './plugins.js';
import { collectDemo } from '../demo/collectDemo.js';
import { getTypesPath } from '../reference/paths.js';
import { readSnapshot } from '../reference/readSnapshot.js';
import { highlight } from '../code/highlight.js';
import type { DocsLoader } from './types.js';

export async function compileResource(loader: DocsLoader, source: string) {
  const { root } = loader.getOptions();
  const configFile = path.join(root, CONFIG_FILE);
  loader.addDependency(configFile);
  const options: { default: DocsConfig } = await import(pathToFileURL(configFile).href);
  const config = normalizeConfig(options.default, root);
  const file = loader.resourcePath;
  const query = new URLSearchParams(loader.resourceQuery);

  const variant = query.get('demo');

  if (variant) {
    const resolve = loader.getResolve({});

    const demo = await collectDemo(file, config, {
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
  }

  if (query.has('types')) {
    const input = getTypesPath(config.generatedDir, query.get('types') ?? '');

    if (isPending(input)) {
      loader.addMissingDependency(input);

      return 'export default null;';
    }

    loader.addDependency(input);
    const { parts } = readSnapshot(input);

    return `export default ${JSON.stringify({ parts })};`;
  }

  const provider = path.resolve(root, config.components);
  const request = path.relative(path.dirname(file), provider).split(path.sep).join('/');

  const result = await compile(
    { path: file, value: source },
    {
      providerImportSource: request.startsWith('.') ? request : `./${request}`,
      remarkPlugins: [remarkGfm, [remarkDocs, { config, loader }], ...(config.remarkPlugins ?? [])],
      rehypePlugins: [...(config.rehypePlugins ?? []), [rehypeTypeLinks, { config, loader }]],
    },
  );

  return String(result);
}
