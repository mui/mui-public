import type { PluginObject, PluginPass, types as BabelTypes } from '@babel/core';

export interface Options {
  errorCodesPath?: string;
  runtimeModule?: string;
  detection?: 'opt-in' | 'opt-out';
  outExtension?: string;
  /**
   * Product name to start the development messages of minified errors with, e.g. `'MUI'` turns
   * `'Expected a ref.'` into `'MUI error #3: Expected a ref.'`. A minified message that starts
   * with `'MUI: '` fails the build. Errors that aren't minified are left as they are.
   */
  errorPrefix?: string;
  collectErrors?: Set<string | Error>;
}

declare function plugin(
  babel: { types: typeof BabelTypes },
  options: Options,
): PluginObject<PluginPass>;

export default plugin;
