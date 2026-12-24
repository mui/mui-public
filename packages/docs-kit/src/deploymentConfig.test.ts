import { afterEach, expect, it, vi } from 'vitest';

const unsetEnv = {
  CONTEXT: undefined,
  HEAD: undefined,
  DEPLOY_ENV: undefined,
  SHOW_PRIVATE_PAGES: undefined,
};

async function loadConfig(env: Record<string, string | undefined>) {
  vi.resetModules();

  for (const [name, value] of Object.entries({ ...unsetEnv, ...env })) {
    vi.stubEnv(name, value);
  }

  return import('@mui/internal-docs-kit/nextjs');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  { env: {}, deployEnv: 'development', showPrivate: 'true' },
  { env: { CONTEXT: 'deploy-preview' }, deployEnv: 'pull-request', showPrivate: 'true' },
  {
    env: { CONTEXT: 'production', HEAD: 'master' },
    deployEnv: 'staging',
    showPrivate: 'false',
  },
  {
    env: { CONTEXT: 'branch-deploy', HEAD: 'docs-v1' },
    deployEnv: 'production',
    showPrivate: 'false',
  },
])('sets $deployEnv from $env', async ({ env, deployEnv, showPrivate }) => {
  const { withDeploymentConfig } = await loadConfig(env);
  const expected = { DEPLOY_ENV: deployEnv, SHOW_PRIVATE_PAGES: showPrivate };

  expect(process.env).toMatchObject(expected);
  expect(withDeploymentConfig({}).env).toMatchObject(expected);
});

it('links to the deployed commit', async () => {
  const { withDeploymentConfig } = await loadConfig({
    REPOSITORY_URL: 'https://github.com/mui/shop.git',
    COMMIT_REF: 'abc123',
  });

  expect(withDeploymentConfig({}).env).toMatchObject({
    SOURCE_CODE_ROOT_URL: 'https://github.com/mui/shop/tree/abc123/',
    SOURCE_CODE_ROOT_DIR: new URL('../../../', import.meta.url).href,
  });
});

it('keeps the settings of the site', async () => {
  const { withDeploymentConfig } = await loadConfig({});

  const config = withDeploymentConfig({
    trailingSlash: false,
    env: { LIB_VERSION: '1.0.0' },
    experimental: { webpackBuildWorker: false },
  });

  expect(config).toMatchObject({
    trailingSlash: false,
    reactStrictMode: true,
    env: { LIB_VERSION: '1.0.0', DEPLOY_ENV: 'development' },
    experimental: { webpackBuildWorker: false, scrollRestoration: true },
  });
});

it.each([
  { isServer: true, layer: 'rsc' },
  { isServer: false, layer: undefined },
])('compiles MDX in layer $layer when isServer is $isServer', async ({ isServer, layer }) => {
  const { withDeploymentConfig } = await loadConfig({});
  const swc = { loader: 'next-swc-loader', options: { bundleLayer: undefined } };
  const webpackConfig = { module: { rules: [{ test: /\.mdx$/, use: [swc, 'mdx-loader'] }] } };

  withDeploymentConfig({}).webpack?.(webpackConfig, { isServer } as any);

  const [mdxRule] = webpackConfig.module.rules;
  expect(mdxRule.use).toEqual([
    { loader: 'next-swc-loader', options: { bundleLayer: layer } },
    'mdx-loader',
  ]);
  expect(swc.options.bundleLayer).toBeUndefined();
});
