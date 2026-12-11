import type { PluginObject, PluginPass, types as BabelTypes } from '@babel/core';

export interface Options {
  errorCodesPath?: string;
  runtimeModule?: string;
  detection?: 'opt-in' | 'opt-out';
  outExtension?: string;
  /**
   * Product name to start development messages with, e.g. `'MUI'` turns `'Expected a ref.'`
   * into `'MUI error #3: Expected a ref.'`. Leave the prefix out of the messages themselves.
   */
  errorPrefix?: string;
  collectErrors?: Set<string | Error>;
}

declare function plugin(
  babel: { types: typeof BabelTypes },
  options: Options,
): PluginObject<PluginPass>;

export default plugin;
