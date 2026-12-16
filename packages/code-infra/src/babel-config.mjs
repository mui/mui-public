import pluginReactConstantElements from '@babel/plugin-transform-react-constant-elements';
import pluginReactPureAnnotations from '@babel/plugin-transform-react-pure-annotations';
import pluginTransformRuntime from '@babel/plugin-transform-runtime';
import presetEnv from '@babel/preset-env';
import presetReact from '@babel/preset-react';
import presetTypescript from '@babel/preset-typescript';
import pluginDisplayName from '@mui/internal-babel-plugin-display-name';
import pluginMinifyErrors from '@mui/internal-babel-plugin-minify-errors';
import pluginResolveImports from '@mui/internal-babel-plugin-resolve-imports';
import pluginOptimizeClsx from 'babel-plugin-optimize-clsx';
import pluginReactCompiler from 'babel-plugin-react-compiler';
import pluginTransformImportMeta from 'babel-plugin-transform-import-meta';
import pluginRemovePropTypes from 'babel-plugin-transform-react-remove-prop-types';
import pluginTransformInlineEnvVars from './babelPluginInlineEnvironmentVariables.mjs';

// Plain TypeScript, ie. files that can't contain JSX.
const TS_WITHOUT_JSX = /\.[cm]?ts$/;

// Work `code-infra build-new` leaves to Oxc and Rolldown.
const OXC_HANDLED_PLUGINS = new Set([
  'babel-plugin-transform-inline-environment-variables',
  'babel-plugin-transform-import-meta',
  '@mui/internal-babel-plugin-resolve-imports',
]);

/**
 * @typedef {'annotation' | 'syntax' | 'infer' | 'all'} ReactCompilationMode
 */

/**
 * @typedef {'babel' | 'oxc'} Compiler
 */

/**
 * @param {Object} param0
 * @param {boolean} [param0.debug]
 * @param {boolean} [param0.optimizeClsx]
 * @param {boolean} [param0.hoistStaticJsx] - Hoist static JSX elements. Only for packages that depend on React.
 * @param {boolean} [param0.removePropTypes]
 * @param {boolean} [param0.noResolveImports]
 * @param {'cjs' | 'esm'} param0.bundle
 * @param {string | null} param0.outExtension - Specify the output file extension.
 * @param {string} param0.runtimeVersion
 * @param {string} [param0.reactCompilerReactVersion]
 * @param {ReactCompilationMode} [param0.reactCompilerMode]
 * @param {{ allowedCallees?: Record<string, string[]> }} [param0.displayName] - Options for the display name plugin.
 * @param {string} [param0.errorCodesPath]
 * @param {'opt-in' | 'opt-out'} [param0.errorCodesDetection]
 * @param {Compiler} [param0.compiler] - `oxc` keeps only the plugins Oxc has no equivalent for.
 * @returns {import('@babel/core').InputOptions} The base Babel configuration.
 */
export function getBaseConfig({
  debug = false,
  optimizeClsx = false,
  hoistStaticJsx = false,
  removePropTypes = false,
  noResolveImports = false,
  bundle,
  runtimeVersion,
  outExtension,
  reactCompilerReactVersion,
  reactCompilerMode,
  displayName,
  errorCodesPath,
  errorCodesDetection,
  compiler = 'babel',
}) {
  /**
   * @type {import('@babel/preset-env').Options}
   */
  const presetEnvOptions = {
    debug,
    modules: bundle === 'esm' ? false : 'commonjs',
    // @TODO
    browserslistEnv: bundle === 'esm' ? 'stable' : 'node',
  };
  // The only project-specific setting in this shared config right now.
  /** @type {Record<string, string[]>} */
  const allowedCallees = {
    '@base-ui/utils/fastHooks': ['fastComponent', 'fastComponentRef'],
    '@mui/x-internals/forwardRef': ['forwardRef'],
  };
  for (const [moduleName, names] of Object.entries(displayName?.allowedCallees ?? {})) {
    allowedCallees[moduleName] = [...(allowedCallees[moduleName] ?? []), ...names];
  }

  /**
   * @type {import('@babel/core').PluginItem[]}
   */
  const plugins = [
    [
      pluginTransformRuntime,
      {
        version: runtimeVersion,
      },
      '@babel/plugin-transform-runtime',
    ],
    [
      pluginDisplayName,
      { ...displayName, allowedCallees },
      '@mui/internal-babel-plugin-display-name',
    ],
    [
      pluginTransformInlineEnvVars,
      {
        include: [
          'MUI_VERSION',
          'MUI_RELEASE_DATE',
          'MUI_MAJOR_VERSION',
          'MUI_MINOR_VERSION',
          'MUI_PATCH_VERSION',
          'MUI_PRERELEASE',
        ],
      },
      'babel-plugin-transform-inline-environment-variables',
    ],
  ];

  if (errorCodesPath) {
    plugins.push([
      pluginMinifyErrors,
      { errorCodesPath, detection: errorCodesDetection, outExtension: outExtension ?? undefined },
      '@mui/internal-babel-plugin-minify-errors',
    ]);
  }

  if (bundle !== 'esm') {
    plugins.push([pluginTransformImportMeta, {}, 'babel-plugin-transform-import-meta']);
  }

  if (reactCompilerReactVersion) {
    /**
     * @typedef {import('babel-plugin-react-compiler').PluginOptions} ReactCompilerOptions
     */
    /** @type {ReactCompilerOptions} */
    const reactCompilerOptions = {
      target: /** @type {ReactCompilerOptions["target"]} */ (
        reactCompilerReactVersion.split('.')[0] // comes from the package's peerDependencies
      ),
      enableReanimatedCheck: false,
      compilationMode: reactCompilerMode ?? 'annotation',
      // Skip components with errors instead of failing the build
      panicThreshold: 'none',
    };
    // The plugin must be the first one to run
    plugins.unshift([pluginReactCompiler, reactCompilerOptions, 'babel-plugin-react-compiler']);
  }

  if (removePropTypes) {
    plugins.push([
      pluginRemovePropTypes,
      {
        mode: 'unsafe-wrap',
      },
      'babel-plugin-transform-react-remove-prop-types',
    ]);
  }

  if (optimizeClsx) {
    plugins.push([pluginOptimizeClsx, {}, 'babel-plugin-optimize-clsx']);
  }

  if (bundle === 'esm' && !noResolveImports) {
    plugins.push([
      pluginResolveImports,
      { outExtension },
      '@mui/internal-babel-plugin-resolve-imports',
    ]);
  }

  const hoistOverrides = hoistStaticJsx
    ? [
        {
          exclude: /\.(test|spec)(\.[^.]+$|[\\/])/,
          plugins: [pluginReactConstantElements],
        },
      ]
    : [];

  /** @type {import('@babel/core').InputOptions} */
  const config = {
    assumptions: {
      noDocumentAll: true,
      // With our case these assumptions are safe, and the
      // resulting behavior is equivalent to spec mode.
      setPublicClassFields: true,
      privateFieldsAsProperties: true,
      objectRestNoSymbols: true,
      setSpreadProperties: true,
    },
    ignore: [
      // Fix a Windows issue.
      /@babel[\\|/]runtime/,
      // Fix const foo = /{{(.+?)}}/gs; crashing.
      /prettier/,
      '**/*.template.js',
    ],
    presets: [
      [presetEnv, presetEnvOptions],
      [
        presetTypescript,
        {
          // Babel 8 defaults this to `true`, which keeps `import { type A } from 'x'` as a
          // side-effect `import 'x'`. Restore full elision so type-only imports don't create
          // runtime module cycles.
          onlyRemoveTypeImports: false,
        },
      ],
    ],
    plugins,
    overrides: [
      ...hoistOverrides,
      {
        // Babel 8 keeps the JSX parser on for every file the React preset touches, which
        // misparses generic arrows like `<T = unknown>(x) => x` in plain `.ts` files.
        exclude: TS_WITHOUT_JSX,
        presets: [[presetReact, { runtime: 'automatic' }]],
      },
      {
        // The React preset is off for those files, so re-add the one part of it they still
        // need: `/*#__PURE__*/` on `React.createContext()` and friends, without which
        // bundlers keep every unused context.
        include: TS_WITHOUT_JSX,
        plugins: [pluginReactPureAnnotations],
      },
    ],
  };
  if (compiler === 'babel') {
    return config;
  }

  return {
    assumptions: config.assumptions,
    ignore: config.ignore,
    overrides: hoistOverrides,
    plugins: [
      ...plugins.filter(
        (plugin) => !OXC_HANDLED_PLUGINS.has(/** @type {[unknown, unknown, string]} */ (plugin)[2]),
      ),
      // Oxc only marks JSX as pure, not React calls such as `createContext()`.
      [pluginReactPureAnnotations, {}, '@babel/plugin-transform-react-pure-annotations'],
    ],
  };
}

/**
 * @typedef {Object} Options
 * @prop {'esm' | 'cjs'} [Options.bundle]
 * @prop {boolean} [Options.noResolveImports]
 * @prop {undefined} [options.env]
 */

/**
 * @param {import('@babel/core').ConfigAPI | Options} api
 * @returns {import('@babel/core').InputOptions}
 */
export default function getBabelConfig(api) {
  /** @type {'esm' | 'cjs'} */
  let bundle;
  /** @type {boolean} */
  let noResolveImports;
  /** @type {Compiler} */
  let compiler = 'babel';

  if (api.env) {
    api.cache.using(() => process.env.MUI_ERROR_CODES_PATH);
    api.cache.using(() => process.env.MUI_ERROR_CODES_DETECTION);
    api.cache.using(() => process.env.MUI_HOIST_STATIC_JSX);
    // legacy
    bundle = api.env(['regressions', 'stable']) ? 'esm' : 'cjs';
    // eslint-disable-next-line mui/consistent-production-guard
    noResolveImports = api.env('test') || process.env.NODE_ENV === 'test';
    compiler =
      api.caller((caller) => /** @type {{ compiler?: Compiler }} */ (caller)?.compiler) ?? compiler;
  } else {
    bundle = api.bundle || 'esm';
    noResolveImports = api.noResolveImports || false;
  }

  return getBaseConfig({
    errorCodesPath: process.env.MUI_ERROR_CODES_PATH,
    errorCodesDetection: /** @type {'opt-in' | 'opt-out' | undefined} */ (
      process.env.MUI_ERROR_CODES_DETECTION
    ),
    debug: process.env.MUI_BUILD_VERBOSE === 'true',
    bundle,
    outExtension: process.env.MUI_OUT_FILE_EXTENSION || null,
    // Lower bound of @babel/runtime a consumer must ship; `code-infra build` reads the real
    // version off the package's dependencies instead. Runtime 7 and 8 both satisfy this.
    runtimeVersion: process.env.MUI_BABEL_RUNTIME_VERSION || '^7.25.0',
    hoistStaticJsx: process.env.MUI_HOIST_STATIC_JSX === 'true',
    optimizeClsx: process.env.MUI_OPTIMIZE_CLSX === 'true',
    removePropTypes: process.env.MUI_REMOVE_PROP_TYPES === 'true',
    noResolveImports,
    reactCompilerReactVersion: process.env.MUI_REACT_COMPILER_REACT_VERSION,
    reactCompilerMode: /** @type {ReactCompilationMode} */ (process.env.MUI_REACT_COMPILER_MODE),
    compiler,
  });
}
