import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import { CONFIG_FILE, normalizeConfig } from './docsConfig.js';
import type { DocsConfig } from './docsConfig.js';
import { demoExtensions } from './demo/resolveDemoEntry.js';

export { withDeploymentConfig } from './deploymentConfig.js';

export function withDocs(nextConfig: NextConfig, docsConfig: DocsConfig): NextConfig {
  const root = docsConfig.root ?? nextConfig.outputFileTracingRoot ?? nextConfig.turbopack?.root;
  const config = normalizeConfig(docsConfig, path.resolve(root ?? '.'));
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

  const searchLoader = {
    loader: fileURLToPath(new URL('./loaders/searchLoader.ts', import.meta.url)),
    options,
  };

  const variants = /^\?variants(?:&eager)?$/;
  const links = /^\?links$/;
  const demo = /^\?demo=[^&]+(?:&eager)?$/;
  const types = /^\?types=/;

  const searchIndex = fileURLToPath(new URL('./search/searchIndex.ts', import.meta.url));
  const searchIndexGlob = `**/${path.basename(searchIndex)}`;
  const existingSearchRules = nextConfig.turbopack?.rules?.[searchIndexGlob];
  const searchIndexText = readFileSync(searchIndex, 'utf8').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const searchIndexSource = new RegExp(`^${searchIndexText}$`);

  const routeFiles = `*.{${demoExtensions.join(',')}}`;
  const existingRules = nextConfig.turbopack?.rules?.[routeFiles];
  const existingConfigRules = nextConfig.turbopack?.rules?.[CONFIG_FILE];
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
        [CONFIG_FILE]: [
          ...[existingConfigRules ?? []].flat(),
          { condition: { query: links }, loaders: [typeLinksLoader], as: '*.js' },
          { condition: { query: types }, loaders: [apiReferenceLoader], as: '*.js' },
        ],
        [searchIndexGlob]: [
          ...[existingSearchRules ?? []].flat(),
          { condition: { content: searchIndexSource }, loaders: [searchLoader], as: '*.js' },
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
        { test: searchIndex, use: searchLoader },
      );

      return webpack;
    },
  };
}
