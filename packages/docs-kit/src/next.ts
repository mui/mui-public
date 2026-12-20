import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import { CONFIG_FILE, normalizeConfig } from './core/config.js';
import type { DocsConfig } from './core/config.js';
import { waitForInput } from './core/waitForInput.js';
import { demoExtensions } from './demo/demoIndex.js';

export function withDocs(
  nextConfig: NextConfig,
  docsConfig: DocsConfig,
): NextConfig | Promise<NextConfig> {
  const config = normalizeConfig(docsConfig, docsConfig.root);
  const options = { root: config.root };

  const variantsLoader = {
    loader: fileURLToPath(new URL('./loaders/variants.ts', import.meta.url)),
    options,
  };

  const linksLoader = {
    loader: fileURLToPath(new URL('./loaders/links.ts', import.meta.url)),
    options,
  };

  const demoLoader = {
    loader: fileURLToPath(new URL('./loaders/demo.ts', import.meta.url)),
    options,
  };

  const typesLoader = {
    loader: fileURLToPath(new URL('./loaders/types.ts', import.meta.url)),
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
          { condition: { query: variants }, loaders: [variantsLoader], as: '*.js' },
          { condition: { query: demo }, loaders: [demoLoader], as: '*.js' },
        ],
        [CONFIG_FILE]: [
          { condition: { query: links }, loaders: [linksLoader], as: '*.js' },
          { condition: { query: types }, loaders: [typesLoader], as: '*.js' },
        ],
      },
    },
    webpack(base, context) {
      const webpack = nextConfig.webpack?.(base, context) ?? base;
      const isConfig = (file: string) => path.basename(file) === CONFIG_FILE;

      webpack.module.rules.push(
        { test: demoFile, resourceQuery: variants, use: variantsLoader },
        { test: demoFile, resourceQuery: demo, use: demoLoader },
        { test: isConfig, resourceQuery: links, use: linksLoader },
        { test: isConfig, resourceQuery: types, use: typesLoader },
      );

      return webpack;
    },
  };

  const navigation = waitForInput(path.join(config.generatedDir, 'search.json'));

  return navigation ? navigation.then(() => result) : result;
}
