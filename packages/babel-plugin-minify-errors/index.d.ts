import type { PluginObject, PluginPass, types as BabelTypes } from '@babel/core';

export interface Options {
  errorCodesPath?: string;
  /**
   * Module whose default export formats minified errors. Production code calls it with
   * `(code, ...runtimeValues)`, development code with `(message, code)`.
   */
  runtimeModule?: string;
  detection?: 'opt-in' | 'opt-out';
  outExtension?: string;
  collectErrors?: Set<string | Error>;
}

declare function plugin(
  babel: { types: typeof BabelTypes },
  options: Options,
): PluginObject<PluginPass>;

export default plugin;
