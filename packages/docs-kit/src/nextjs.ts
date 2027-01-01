import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import { CONFIG_FILE, normalizeConfig } from './docsConfig.js';
import type { DocsConfig } from './docsConfig.js';
import { demoExtensions } from './demo/resolveDemoEntry.js';
import { configVersion } from './utils/configVersion.js';

type TurbopackRules = NonNullable<NonNullable<NextConfig['turbopack']>['rules']>;

type TurbopackRule = Extract<TurbopackRules[string], unknown[]>[number];

function addToMdxRule(rule: TurbopackRule, loader: Extract<TurbopackRule, { loader: string }>) {
  if (typeof rule === 'string' || !('loaders' in rule)) {
    return rule;
  }

  const isMdx = rule.loaders?.some(
    (item) => typeof item !== 'string' && item.options?.remarkPlugins,
  );

  return isMdx ? { ...rule, loaders: [...(rule.loaders ?? []), loader] } : rule;
}

export { withDeploymentConfig } from './deploymentConfig.js';

const PACKAGE_NAME = '@mui/internal-docs-kit';

export function withDocs(nextConfig: NextConfig, docsConfig: DocsConfig): NextConfig {
  const root = docsConfig.root ?? nextConfig.outputFileTracingRoot ?? nextConfig.turbopack?.root;
  const config = normalizeConfig(docsConfig, path.resolve(root ?? '.'));
  const version = configVersion(config.configFile);
  const options = { root: config.root, version };

  const configVersionLoader = {
    loader: fileURLToPath(new URL('./loaders/configVersionLoader.ts', import.meta.url)),
    options: { version },
  };

  const rules = Object.fromEntries(
    Object.entries(nextConfig.turbopack?.rules ?? {}).map(([glob, value]) => [
      glob,
      [value].flat().map((rule) => addToMdxRule(rule, configVersionLoader)),
    ]),
  );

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
  const existingSearchRules = rules[searchIndexGlob];
  const searchIndexText = readFileSync(searchIndex, 'utf8').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const searchIndexSource = new RegExp(`^${searchIndexText}$`);

  const routeFiles = `*.{${demoExtensions.join(',')}}`;
  const existingRules = rules[routeFiles];
  const existingConfigRules = rules[CONFIG_FILE];
  const demoFile = new RegExp(`\\.(?:${demoExtensions.join('|')})$`);

  return {
    ...nextConfig,
    // Otherwise the Pages Router loads the search index without its loader.
    transpilePackages: [...(nextConfig.transpilePackages ?? []), PACKAGE_NAME],
    turbopack: {
      ...nextConfig.turbopack,
      rules: {
        ...rules,
        [routeFiles]: [
          ...(existingRules ?? []),
          { condition: { query: variants }, loaders: [demoVariantsLoader], as: '*.js' },
          { condition: { query: demo }, loaders: [demoSourceLoader], as: '*.js' },
        ],
        [CONFIG_FILE]: [
          ...(existingConfigRules ?? []),
          { condition: { query: links }, loaders: [typeLinksLoader], as: '*.js' },
          { condition: { query: types }, loaders: [apiReferenceLoader], as: '*.js' },
        ],
        [searchIndexGlob]: [
          ...(existingSearchRules ?? []),
          { condition: { content: searchIndexSource }, loaders: [searchLoader], as: '*.js' },
        ],
      },
    },
    webpack(base, context) {
      const webpack = nextConfig.webpack?.(base, context) ?? base;
      const isConfig = (file: string) => path.basename(file) === CONFIG_FILE;

      if (webpack.cache?.type === 'filesystem') {
        webpack.cache.version = `${webpack.cache.version}|${version}`;
      }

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
