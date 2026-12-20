import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import { CONFIG_FILE, normalizeConfig } from './core/config.js';
import type { DocsConfig } from './core/config.js';
import { waitForInput } from './core/waitForInput.js';

export function withDocs(
  nextConfig: NextConfig,
  docsConfig: DocsConfig,
): NextConfig | Promise<NextConfig> {
  const config = normalizeConfig(docsConfig, docsConfig.root);
  const options = { root: config.root };

  const demoLoader = {
    loader: fileURLToPath(new URL('./loaders/demo.ts', import.meta.url)),
    options,
  };

  const typesLoader = {
    loader: fileURLToPath(new URL('./loaders/types.ts', import.meta.url)),
    options,
  };

  const demo = /^\?demo=[^&]+(?:&eager)?$/;
  const types = /^\?types=/;

  const routeFiles = '*.{tsx,ts,jsx,js}';

  const result: NextConfig = {
    ...nextConfig,
    turbopack: {
      ...nextConfig.turbopack,
      rules: {
        ...nextConfig.turbopack?.rules,
        [routeFiles]: { condition: { query: demo }, loaders: [demoLoader], as: '*.js' },
        [CONFIG_FILE]: { condition: { query: types }, loaders: [typesLoader], as: '*.js' },
      },
    },
    webpack(base, context) {
      const webpack = nextConfig.webpack?.(base, context) ?? base;
      webpack.module.rules.push(
        { test: /\.[jt]sx?$/, resourceQuery: demo, use: demoLoader },
        {
          test: (file: string) => path.basename(file) === CONFIG_FILE,
          resourceQuery: types,
          use: typesLoader,
        },
      );

      return webpack;
    },
  };

  const navigation = waitForInput(path.join(config.generatedDir, 'search.json'));

  return navigation ? navigation.then(() => result) : result;
}
