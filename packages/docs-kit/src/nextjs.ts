import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import { CONFIG_FILE, normalizeConfig } from './docsConfig.js';
import type { DocsConfig } from './docsConfig.js';
import { waitForInput } from './generation/waitForInput.js';
import { demoExtensions } from './demo/findDemoIndex.js';

export function withDocs(
  nextConfig: NextConfig,
  docsConfig: DocsConfig,
): NextConfig | Promise<NextConfig> {
  const config = normalizeConfig(docsConfig, docsConfig.root);
  const options = { root: config.root };

  const demoVariantsLoader = {
    loader: fileURLToPath(new URL('./loaders/demoVariantsLoader.ts', import.meta.url)),
    options,
  };

  const typeLinksLoader = {
    loader: fileURLToPath(new URL('./loaders/typeLinksLoader.ts', import.meta.url)),
    options,
  };

  const demoSourceLoader = {
    loader: fileURLToPath(new URL('./loaders/demoSourceLoader.ts', import.meta.url)),
    options,
  };

  const apiReferenceLoader = {
    loader: fileURLToPath(new URL('./loaders/apiReferenceLoader.ts', import.meta.url)),
    options,
  };

  const variants = /^\?variants(?:&eager)?$/;
  const links = /^\?links$/;
  const demo = /^\?demo=[^&]+(?:&eager)?$/;
  const types = /^\?types=/;

  const routeFiles = `*.{${demoExtensions.join(',')}}`;
  const demoFile = new RegExp(`\\.(?:${demoExtensions.join('|')})$`);

  const result: NextConfig = {
    ...nextConfig,
    turbopack: {
      ...nextConfig.turbopack,
      rules: {
        ...nextConfig.turbopack?.rules,
        [routeFiles]: [
          { condition: { query: variants }, loaders: [demoVariantsLoader], as: '*.js' },
          { condition: { query: demo }, loaders: [demoSourceLoader], as: '*.js' },
        ],
        [CONFIG_FILE]: [
          { condition: { query: links }, loaders: [typeLinksLoader], as: '*.js' },
          { condition: { query: types }, loaders: [apiReferenceLoader], as: '*.js' },
        ],
      },
    },
    webpack(base, context) {
      const webpack = nextConfig.webpack?.(base, context) ?? base;
      const isConfig = (file: string) => path.basename(file) === CONFIG_FILE;

      webpack.module.rules.push(
        { test: demoFile, resourceQuery: variants, use: demoVariantsLoader },
        { test: demoFile, resourceQuery: demo, use: demoSourceLoader },
        { test: isConfig, resourceQuery: links, use: typeLinksLoader },
        { test: isConfig, resourceQuery: types, use: apiReferenceLoader },
      );

      return webpack;
    },
  };

  const navigation = waitForInput(path.join(config.generatedDir, 'search.json'));

  return navigation ? navigation.then(() => result) : result;
}
