import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import * as os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { NextConfig } from 'next';

interface WebpackRule {
  test?: unknown;
  issuerLayer?: string;
  use?: unknown;
  oneOf?: WebpackRule[];
  rules?: WebpackRule[];
}

const STAGING_BRANCHES = ['master', 'next'];

const RSC_LAYER = 'rsc';

// See https://docs.netlify.com/configure-builds/environment-variables/#build-metadata.
function getDeployEnv() {
  const { CONTEXT, HEAD = '' } = process.env;

  if (CONTEXT === 'deploy-preview') {
    return 'pull-request';
  }

  if (CONTEXT !== 'production' && CONTEXT !== 'branch-deploy') {
    return 'development';
  }

  return STAGING_BRANCHES.includes(HEAD) ? 'staging' : 'production';
}

const DEPLOY_ENV = getDeployEnv();
const SHOW_PRIVATE_PAGES = String(DEPLOY_ENV !== 'production' && DEPLOY_ENV !== 'staging');

// Set on import because sites read these while building the config they pass in.
Object.assign(process.env, { DEPLOY_ENV, SHOW_PRIVATE_PAGES });

function readGit(...args: string[]) {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function readRepositoryUrl(repoRoot: string): string | undefined {
  try {
    const { repository } = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

    return repository?.url ?? repository;
  } catch {
    return undefined;
  }
}

function getSourceEnv() {
  const repoRoot = readGit('rev-parse', '--show-toplevel');
  const repositoryUrl = process.env.REPOSITORY_URL ?? readRepositoryUrl(repoRoot);
  const ref = process.env.COMMIT_REF ?? readGit('rev-parse', 'HEAD');
  const repository = repositoryUrl?.replace(/^git\+/, '').replace(/(?:\.git)?\/?$/, '');

  return {
    SOURCE_CODE_ROOT_URL: repository && ref ? `${repository}/tree/${ref}/` : '',
    SOURCE_CODE_ROOT_DIR: repoRoot && pathToFileURL(path.join(repoRoot, '/')).href,
  };
}

function setRscLayer(loader: any) {
  if (!loader?.loader?.includes('next-swc-loader')) {
    return loader;
  }

  const bundleLayer = loader.options?.bundleLayer ?? RSC_LAYER;

  return { ...loader, options: { ...loader.options, bundleLayer } };
}

// Webpack builds reject metadata exports in MDX pages without this layer.
// Remove once https://github.com/vercel/next.js/issues/91735 is fixed.
function fixMdxLayers(rules: WebpackRule[]) {
  for (const rule of rules) {
    if (rule?.use && rule.test instanceof RegExp && rule.test.test('page.mdx')) {
      const { use } = rule;
      delete rule.use;
      rule.oneOf = [{ issuerLayer: RSC_LAYER, use: [use].flat().map(setRscLayer) }, { use }];
      continue;
    }

    fixMdxLayers(rule?.oneOf ?? []);
    fixMdxLayers(rule?.rules ?? []);
  }
}

/**
 * Add the Next.js and Netlify settings MUI docs sites share. Settings in nextConfig take
 * precedence. Apply it before withMDX and withDocs.
 */
export function withDeploymentConfig(nextConfig: NextConfig): NextConfig {
  return {
    trailingSlash: true,
    reactStrictMode: true,
    productionBrowserSourceMaps: true,
    ...nextConfig,
    webpack(config, context) {
      if (context.isServer) {
        fixMdxLayers(config.module.rules);
      }

      return nextConfig.webpack?.(config, context) ?? config;
    },
    env: {
      DEPLOY_ENV,
      SHOW_PRIVATE_PAGES,
      COMMIT_REF: process.env.COMMIT_REF,
      PULL_REQUEST_ID: process.env.REVIEW_ID,
      ENABLE_AD_IN_DEV_MODE: process.env.ENABLE_AD_IN_DEV_MODE,
      SITE_DEPLOY_URL: process.env.DEPLOY_URL,
      SITE_NAME: process.env.SITE_NAME,
      REPOSITORY_URL: process.env.REPOSITORY_URL,
      BRANCH: process.env.BRANCH,
      ...getSourceEnv(),
      TEMPLATE_IMAGE_URL: '',
      ...nextConfig.env,
    },
    experimental: {
      scrollRestoration: true,
      workerThreads: false,
      // Next.js turns this off when a webpack function is set, which raises peak memory.
      webpackBuildWorker: true,
      ...(process.env.CI && {
        cpus: Number(process.env.NEXT_PARALLELISM) || os.availableParallelism(),
      }),
      ...nextConfig.experimental,
    },
    typescript: {
      ignoreBuildErrors: true,
      tsconfigPath: './tsconfig.json',
      ...nextConfig.typescript,
    },
  };
}
