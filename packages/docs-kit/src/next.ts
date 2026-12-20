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
  const loader = fileURLToPath(new URL('./loader.ts', import.meta.url));
  const options = { root: config.root };
  const rule = { loader, options };
  const demo = /^\?demo=[^&]+(?:&eager)?$/;
  const types = /^\?types=/;

  const result: NextConfig = {
    ...nextConfig,
    pageExtensions: [
      ...new Set([...(nextConfig.pageExtensions ?? ['tsx', 'ts', 'jsx', 'js']), 'mdx']),
    ],
    turbopack: {
      ...nextConfig.turbopack,
      rules: {
        ...nextConfig.turbopack?.rules,
        '*.mdx': { loaders: [rule], as: '*.js' },
        '*.{tsx,ts,jsx,js}': { condition: { query: demo }, loaders: [rule], as: '*.js' },
        [CONFIG_FILE]: { condition: { query: types }, loaders: [rule], as: '*.js' },
      },
    },
    webpack(base, context) {
      const webpack = nextConfig.webpack?.(base, context) ?? base;
      webpack.module.rules.push(
        // Applying the default SWC loader here rejects server metadata exports as client code.
        { test: /\.mdx$/, use: rule },
        { test: /\.[jt]sx?$/, resourceQuery: demo, use: rule },
        {
          test: (file: string) => path.basename(file) === CONFIG_FILE,
          resourceQuery: types,
          use: rule,
        },
      );

      return webpack;
    },
  };

  const navigation = waitForInput(path.join(config.generatedDir, 'search.json'));

  return navigation ? navigation.then(() => result) : result;
}
