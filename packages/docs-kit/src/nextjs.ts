import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import type { DocsConfig } from './docsConfig.js';
import { demoExtensions } from './demo/resolveDemoEntry.js';

export { withDeploymentConfig } from './deploymentConfig.js';

export function withDocs(nextConfig: NextConfig, docsConfig: DocsConfig): NextConfig {
  const root = docsConfig.root ?? nextConfig.outputFileTracingRoot ?? nextConfig.turbopack?.root;
  const options = { root: path.resolve(root ?? '.') };

  const demoVariantsLoader = {
    loader: fileURLToPath(new URL('./loaders/demoVariantsLoader.ts', import.meta.url)),
    options,
  };

  const demoSourceLoader = {
    loader: fileURLToPath(new URL('./loaders/demoSourceLoader.ts', import.meta.url)),
    options,
  };

  const variants = /^\?variants(?:&eager)?$/;
  const demo = /^\?demo=[^&]+(?:&eager)?$/;

  const routeFiles = `*.{${demoExtensions.join(',')}}`;
  const existingRules = nextConfig.turbopack?.rules?.[routeFiles];
  const demoFile = new RegExp(`\\.(?:${demoExtensions.join('|')})$`);

  return {
    ...nextConfig,
    turbopack: {
      ...nextConfig.turbopack,
      rules: {
        ...nextConfig.turbopack?.rules,
        [routeFiles]: [
          ...[existingRules ?? []].flat(),
          { condition: { query: variants }, loaders: [demoVariantsLoader], as: '*.js' },
          { condition: { query: demo }, loaders: [demoSourceLoader], as: '*.js' },
        ],
      },
    },
    webpack(base, context) {
      const webpack = nextConfig.webpack?.(base, context) ?? base;

      webpack.module.rules.push(
        { test: demoFile, resourceQuery: variants, use: demoVariantsLoader },
        { test: demoFile, resourceQuery: demo, use: demoSourceLoader },
      );

      return webpack;
    },
  };
}
