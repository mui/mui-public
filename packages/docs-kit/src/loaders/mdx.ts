import path from 'node:path';
import { compile } from '@mdx-js/mdx';
import remarkGfm from 'remark-gfm';
import { remarkDocs, rehypeTypeLinks } from '../mdx/plugins.js';
import { createLoader } from './createLoader.js';

const mdxLoader = createLoader(async (loader, config, source) => {
  const file = loader.resourcePath;
  const provider = path.resolve(config.root, config.components);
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
});

export { mdxLoader as default, mdxLoader as 'module.exports' };
